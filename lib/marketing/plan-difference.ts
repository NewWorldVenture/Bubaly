// lib/marketing/plan-difference.ts — the short "What's the difference?" table
// that sits above the full feature matrix on /pricing.
//
// The full matrix is ~60 rows and answers "is X included?". A parent comparing
// the two paid plans needs six rows that answer "what changes for us?". Those
// six rows are NOT a second source of truth: each one names the feature
// catalogue keys it stands for (lib/constants/feature-catalog.ts), and which
// plan includes it is worked out from the SAME resolved tiers the full matrix
// renders — catalogue defaults plus the admin's Tier & Features overrides. So
// moving a feature between plans moves the check in both tables at once, and a
// row can never promise a feature the plan does not open.
//
// Pure and client-safe; the server page resolves the tiers and passes the rows.

import { FEATURE_CATALOG_BY_KEY, type FeatureTier } from '@/lib/constants/feature-catalog';

/** The tiers a row can land on: the trial is Family Basic, so 'free' reads as "in both plans". */
export type DifferenceTier = Exclude<FeatureTier, 'off'>;

export type PlanDifferenceRowDef = {
  key: string;
  /** The plain-language outcome, as a catalogue key. */
  labelKey: string;
  /** Feature catalogue keys this row stands for. A plan includes the row only if it opens all of them. */
  features: readonly string[];
};

export type PlanDifferenceRow = { key: string; labelKey: string; tier: DifferenceTier };

/** At most this many rows: the point of the table is that it can be read at a glance. */
export const PLAN_DIFFERENCE_MAX_ROWS = 6;

export const PLAN_DIFFERENCE_ROWS: readonly PlanDifferenceRowDef[] = [
  { key: 'organize', labelKey: 'pricingContent.differenceOrganize', features: ['calendar', 'tasks-chores', 'meals', 'groceries', 'messages'] },
  // Basic and Plus both carry an unlimited AI allowance (lib/constants/ai-allowance.ts).
  { key: 'assistant', labelKey: 'pricingContent.differenceAssistant', features: ['ai-assistant', 'ai-concierge'] },
  { key: 'kitchen', labelKey: 'pricingContent.differenceKitchen', features: ['kitchen'] },
  { key: 'homeAdmin', labelKey: 'pricingContent.differenceHomeAdmin', features: ['health', 'trips', 'renewals', 'scan-center'] },
  { key: 'briefings', labelKey: 'pricingContent.differenceBriefings', features: ['daily-briefing', 'weekly-briefing'] },
  { key: 'handled', labelKey: 'pricingContent.differenceHandled', features: ['autopilot', 'sports', 'rewards'] },
];

const RANK: Record<DifferenceTier, number> = { free: 0, basic: 1, plus: 2 };

/**
 * The rows with the plan each first appears on, from resolved feature tiers
 * (catalogue default where `resolved` has no entry). A row any of whose
 * features is switched off is left out entirely rather than shown with a
 * check it could not keep.
 */
export function planDifferenceRows(
  resolved: Readonly<Record<string, FeatureTier | undefined>>,
  rows: readonly PlanDifferenceRowDef[] = PLAN_DIFFERENCE_ROWS,
): PlanDifferenceRow[] {
  const out: PlanDifferenceRow[] = [];
  for (const row of rows) {
    let tier: DifferenceTier = 'free';
    let off = row.features.length === 0;
    for (const feature of row.features) {
      const t = resolved[feature] ?? FEATURE_CATALOG_BY_KEY[feature]?.defaultTier ?? 'off';
      if (t === 'off') { off = true; break; }
      if (RANK[t] > RANK[tier]) tier = t;
    }
    if (!off) out.push({ key: row.key, labelKey: row.labelKey, tier });
  }
  return out.slice(0, PLAN_DIFFERENCE_MAX_ROWS);
}

/** Does a plan include a row? Family+ includes everything Family Basic does. */
export function planIncludes(plan: 'basic' | 'plus', tier: DifferenceTier): boolean {
  return RANK[plan] >= RANK[tier];
}
