// The EU/EEA and UK 14-day cancellation right, for the one plan.
//
// Buyers in the EU/EEA and the UK may cancel an online purchase within 14 days.
// A service can start inside those 14 days only when the buyer asks for that
// and acknowledges what it means. In one-plan mode
// (lib/constants/single-plan.ts) a buyer there is asked first: checkout and
// change-plan answer WITHDRAWAL_CONSENT_CODE until the request carries
// `startNow: true`, which the in-app screens send only after the buyer ticks
// the box (components/billing/withdrawal-consent.tsx). The acknowledgement is
// recorded on the Checkout Session and the subscription's metadata.
//
// Where the buyer is comes from Vercel's edge (x-vercel-ip-country). With no
// country at all the buyer is asked, since asking a buyer outside the EU/UK
// costs a tick and not asking one inside costs the no-refund term.
//
// This is not legal advice: what a buyer who cancels within 14 days is owed
// (a refund less the days used, for a service) is for the owner to confirm.

import { isSinglePlanMode } from '@/lib/constants/single-plan';

export const WITHDRAWAL_CONSENT_CODE = 'withdrawal_consent_required';

/** EU member states, the other EEA states, and the UK. */
const EEA_AND_UK = new Set([
  'AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IE', 'IT', 'LV', 'LT', 'LU', 'MT',
  'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE',
  'IS', 'LI', 'NO',
  'GB',
]);

export function buyerNeedsWithdrawalConsent(country: string | null | undefined): boolean {
  if (!isSinglePlanMode()) return false;
  const code = country?.trim().toUpperCase();
  if (!code || code === 'XX') return true;
  return EEA_AND_UK.has(code);
}

/** Read from the request; null when the edge sent no country. */
export function requestCountry(headers: Pick<Headers, 'get'>): string | null {
  return headers.get('x-vercel-ip-country');
}

/** The sentence Stripe Checkout adds when the buyer asked to start now. */
export const WITHDRAWAL_WAIVER_CHECKOUT_TEXT =
  'You asked Bubaly to start your plan now, inside your 14-day cancellation period, and acknowledged what that means for a refund.';
