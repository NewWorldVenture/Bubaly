// One-plan pricing, behind a switch.
//
// With the switch on, Bubaly sells ONE plan, named "Bubaly", that includes
// everything (today's Family+ level, plan level 2):
//   - a monthly price and a yearly price, both set in the environment, so the
//     amounts live in deployment settings and not in this repository
//   - the 5-day free trial gives the whole plan, not Family Basic
//   - Family Basic is no longer sold (checkout refuses it, upgrade paths aim at
//     the one plan)
//   - the yearly plan is paid up front and is non-refundable; the pricing page
//     and Stripe Checkout both say so
//
// It reuses the existing `plus` / `plus_annual` slugs and Stripe plan keys, so
// entitlement and the database need no change. Its Stripe prices come from
// STRIPE_PRICE_PLAN_MONTHLY / STRIPE_PRICE_PLAN_ANNUAL (lib/stripe.ts), and
// checkout verifies each price's amount against the amounts below
// (verifyStripePlanPrice), so a mismatched price is refused, never charged.
//
// Settings (all NEXT_PUBLIC_ values are inlined at build time, so a change
// needs a redeploy):
//   NEXT_PUBLIC_BUBALY_SINGLE_PLAN=on
//   NEXT_PUBLIC_BUBALY_PLAN_MONTHLY_CENTS=<whole cents>
//   NEXT_PUBLIC_BUBALY_PLAN_ANNUAL_CENTS=<whole cents>
// The switch counts as on only when both amounts are set to whole, positive
// cents; otherwise today's plans stay in place.
//
// The plan card promises a bot and an email address for EACH member only when
// those features are switched on (NEXT_PUBLIC_BUBALY_MEMBER_BOTS=on,
// NEXT_PUBLIC_BUBALY_MEMBER_EMAILS=on). Until then it promises the family's
// Bubaly Bot and the family address, which are live today.

export const SINGLE_PLAN_FLAG = 'NEXT_PUBLIC_BUBALY_SINGLE_PLAN';

function wholeCents(raw: string | undefined): number | null {
  if (!raw || !/^\d+$/.test(raw.trim())) return null;
  const value = Number(raw.trim());
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

export function singlePlanMonthlyCents(): number | null {
  return wholeCents(process.env.NEXT_PUBLIC_BUBALY_PLAN_MONTHLY_CENTS);
}

export function singlePlanAnnualCents(): number | null {
  return wholeCents(process.env.NEXT_PUBLIC_BUBALY_PLAN_ANNUAL_CENTS);
}

export function isSinglePlanMode(): boolean {
  return process.env.NEXT_PUBLIC_BUBALY_SINGLE_PLAN === 'on'
    && singlePlanMonthlyCents() !== null && singlePlanAnnualCents() !== null;
}

export function memberBotsLive(): boolean {
  return process.env.NEXT_PUBLIC_BUBALY_MEMBER_BOTS === 'on';
}

export function memberEmailsLive(): boolean {
  return process.env.NEXT_PUBLIC_BUBALY_MEMBER_EMAILS === 'on';
}

export const SINGLE_PLAN = {
  name: 'Bubaly',
  /** Plan level the one plan grants (2 = everything in the feature catalog). */
  level: 2 as const,
} as const;

/** Catalogue keys (lib/i18n/messages) for the plan card, rendered through t(). */
export function singlePlanFeatureKeys(): string[] {
  return [
    'pricingSinglePlan.wholeFamily',
    'pricingSinglePlan.unlimitedMembers',
    memberBotsLive() ? 'pricingSinglePlan.bots' : 'pricingSinglePlan.familyBot',
    memberEmailsLive() ? 'pricingSinglePlan.emails' : 'pricingSinglePlan.familyEmail',
    'pricingSinglePlan.unlimitedAi',
    'pricingSinglePlan.everyTool',
  ];
}

/**
 * The words Stripe Checkout shows above its pay button for the one plan's
 * yearly price. Null for every other plan, and when the switch is off.
 */
export const ANNUAL_NO_REFUND_CHECKOUT_TEXT =
  'The yearly plan is paid in full up front and is non-refundable, except where the law requires a refund. '
  + 'You can cancel at any time in Bubaly to stop the next renewal, and you keep the plan until the end of the year you paid for.';

export function checkoutNoRefundText(plan: string): string | null {
  return isSinglePlanMode() && plan === 'plus_annual' ? ANNUAL_NO_REFUND_CHECKOUT_TEXT : null;
}
