// lib/billing/subscription-checkout.ts — the one way a family's subscription
// Checkout is started, shared by /api/billing/checkout and the Free → Checkout
// branch of /api/billing/change-plan.
//
// The two routes used to build their own Checkout Sessions, and they drifted:
//  - change-plan never asked Stripe whether the customer already had a live
//    subscription (checkout did, PAY-DOUBLE-001), so a local row trailing the
//    webhook let it start a second, separately billed subscription;
//  - change-plan never added the Bubaly service fee that /dashboard/billing
//    discloses, so the fee depended on which button was pressed;
//  - neither reused the family's open session, so two tabs (the trial paywall
//    and the upgrade modal, or a client retry) produced two payable sessions
//    that could each complete into another billed subscription.
import 'server-only';
import { createHash } from 'node:crypto';
import type Stripe from 'stripe';
import { canChangeSubscriptionInPlace } from '@/lib/billing/plans';
import { checkoutNoRefundText } from '@/lib/constants/single-plan';
import { WITHDRAWAL_WAIVER_CHECKOUT_TEXT } from '@/lib/billing/withdrawal-consent';
import { serviceFeeAddInvoiceItems, type ServiceFeeConfig } from '@/lib/stripe/service-fee';
import type { createServiceClient } from '@/lib/supabase/server';

type Admin = ReturnType<typeof createServiceClient>;

/** Does Stripe itself hold a live (active/trialing/past_due) subscription for this customer? */
export async function stripeCustomerHasLiveSubscription(stripe: Stripe, customerRef: string): Promise<boolean> {
  const listed = await stripe.subscriptions.list({ customer: customerRef, status: 'all', limit: 20 });
  return listed.data.some((sub) => canChangeSubscriptionInPlace({ status: sub.status, provider_ref: sub.id }));
}

/** Open sessions are payable for 24h; nothing older can still complete. */
const OPEN_SESSION_WINDOW_MS = 24 * 60 * 60 * 1000;
/** Requests for the same family+plan inside this window share one Stripe create. */
const IDEMPOTENCY_BUCKET_MS = 10 * 60 * 1000;

export type FamilyCustomerInput = {
  familyId: string;
  userId: string;
  email: string | null;
  name: string;
  now?: Date;
};

/**
 * Create the Stripe customer for a family that has none recorded yet.
 *
 * Both routes read billing_customers, find nothing, and create. Without a key,
 * two first purchases in flight together (the trial paywall and the upgrade
 * modal, or a double tap) each minted a customer, and since the Checkout
 * idempotency key below names the customer, each then got its OWN payable
 * session: the one-session-per-family guarantee failed for exactly the
 * families that had never paid. The same request inside the bucket now gets
 * Stripe's first answer back. Every parameter is in the key, so a different
 * parent or a renamed family is a different create, never an idempotency
 * mismatch error.
 */
export async function createFamilyStripeCustomer(stripe: Stripe, input: FamilyCustomerInput): Promise<Stripe.Customer> {
  const now = input.now ?? new Date();
  const bucket = Math.floor(now.getTime() / IDEMPOTENCY_BUCKET_MS);
  const idempotencyKey = `bubaly-customer-${createHash('sha256')
    .update(JSON.stringify([input.familyId, input.userId, input.email ?? '', input.name, bucket]))
    .digest('hex').slice(0, 48)}`;
  return stripe.customers.create({
    ...(input.email ? { email: input.email } : {}),
    name: input.name,
    metadata: { family_id: input.familyId, user_id: input.userId },
  }, { idempotencyKey });
}

/**
 * The family's tracked sessions that may still be payable. 'abandoned' is
 * included: the abandoned-checkout cron marks a session so after an hour, but
 * Stripe keeps it payable for 24h, so reading only 'pending' left it neither
 * reused nor expired and let a second payable session be created beside it.
 * Whether a row is actually still open is Stripe's answer, not this status.
 */
async function pendingSessionIds(admin: Admin, familyId: string, now: Date): Promise<{ session_id: string; plan: string | null }[]> {
  try {
    const { data, error } = await admin.from('checkout_sessions')
      .select('session_id, plan')
      .eq('family_id', familyId)
      .in('status', ['pending', 'abandoned'])
      .gte('created_at', new Date(now.getTime() - OPEN_SESSION_WINDOW_MS).toISOString())
      .order('created_at', { ascending: false })
      .limit(10);
    if (error) throw error;
    return data ?? [];
  } catch (error) {
    // The tracking table is best-effort (its insert is), so an unreadable one
    // does not refuse the purchase; the idempotency key still collapses a
    // double submit of the same plan.
    console.error('[billing-checkout] Pending checkout read failed', error);
    return [];
  }
}

function isResourceMissing(error: unknown): boolean {
  return !!error && typeof error === 'object' && (error as { code?: unknown }).code === 'resource_missing';
}

/**
 * A tracked session as Stripe holds it now, or null when Stripe has no such
 * session. A session created under a previous Stripe key (Super Admin switched
 * accounts, or test → live) is `resource_missing` to this key; this key can
 * neither reuse nor expire it, so it is skipped rather than failing every
 * checkout for the 24h it stays tracked. Any OTHER failure is thrown: the
 * session may still be open and payable, and creating another beside it is the
 * double charge this whole helper exists to prevent.
 */
async function trackedSession(stripe: Stripe, sessionId: string): Promise<Stripe.Checkout.Session | null> {
  try {
    return await stripe.checkout.sessions.retrieve(sessionId, { expand: ['line_items'] });
  } catch (error) {
    if (isResourceMissing(error)) {
      console.warn('[billing-checkout] Tracked checkout session is unknown to this Stripe key; skipped', { sessionId });
      return null;
    }
    throw error;
  }
}

/**
 * Close an open session. Expiring one that closed in the meantime (completed,
 * or expired by Stripe or another request) fails, and that is the outcome we
 * wanted: it is treated as closed once Stripe confirms it is no longer open. A
 * session that is still open (or whose state cannot be confirmed) is thrown
 * on, for the same double-charge reason as above.
 */
async function expireSession(stripe: Stripe, sessionId: string): Promise<boolean> {
  try {
    await stripe.checkout.sessions.expire(sessionId);
    return true;
  } catch (error) {
    if (isResourceMissing(error)) return false;
    const now = await trackedSession(stripe, sessionId);
    if (!now || now.status !== 'open') {
      console.warn('[billing-checkout] Checkout session closed before it could be expired', { sessionId, status: now?.status ?? null });
      return false;
    }
    console.error('[billing-checkout] Open checkout session could not be expired', { sessionId, error });
    throw error;
  }
}

/**
 * Is this session a Checkout for exactly these prices (not merely this plan
 * name)? The plan's recurring price, and the service fee's one-off price when
 * one is charged: a session opened under a different fee setting would bill a
 * fee that is no longer disclosed, or skip the one that is.
 */
function sessionIsForPrices(session: Stripe.Checkout.Session, priceIds: string[]): boolean {
  const items = session.line_items?.data;
  if (!items || items.length !== priceIds.length || session.line_items?.has_more) return false;
  const held = items.map((item) => (typeof item.price === 'string' ? item.price : item.price?.id) ?? '').sort();
  const wanted = [...priceIds].sort();
  return held.every((id, i) => id === wanted[i]);
}

export type SubscriptionCheckoutInput = {
  familyId: string;
  customerId: string;
  priceId: string;
  plan: string;
  origin: string;
  settings: ServiceFeeConfig;
  /** The buyer ticked "start now" for the EU/UK 14-day right (lib/billing/withdrawal-consent.ts). */
  startNowAcknowledged?: boolean;
  now?: Date;
};

/**
 * Return a payable Checkout Session for this family and plan: the family's
 * still-open session for the same plan and price when there is one, otherwise
 * a new one after every other open session of theirs has been expired, so at
 * most one session per family can complete into a subscription.
 */
export async function createSubscriptionCheckout(
  stripe: Stripe, admin: Admin, input: SubscriptionCheckoutInput,
): Promise<{ id: string; url: string | null; reused: boolean }> {
  const now = input.now ?? new Date();
  // The Bubaly service fee, as a one-time Price beside the recurring plan
  // (configured in Super Admin → Stripe Setup). A subscription-mode Checkout
  // bills a one-time line item on the first invoice only, and it never becomes
  // a subscription item, so webhook plan-mapping stays on the recurring price.
  // It is NOT `subscription_data.add_invoice_items`: that parameter belongs to
  // the Subscriptions API, Checkout does not have it, and Stripe refuses a
  // create that carries it.
  const feeItems = serviceFeeAddInvoiceItems(input.settings) ?? [];
  const priceIds = [input.priceId, ...feeItems.map((item) => item.price)];
  const expired: string[] = [];
  for (const row of await pendingSessionIds(admin, input.familyId, now)) {
    const open = await trackedSession(stripe, row.session_id);
    if (!open || open.status !== 'open') continue;
    // The plan name alone is not enough: a price replaced in the catalog (or in
    // Super Admin) keeps its plan key, and reusing the old session would bill
    // the old price.
    if (row.plan === input.plan && sessionIsForPrices(open, priceIds) && open.url) {
      return { id: open.id, url: open.url, reused: true };
    }
    if (await expireSession(stripe, open.id)) expired.push(open.id);
  }

  const params: Stripe.Checkout.SessionCreateParams = {
    customer: input.customerId,
    mode: 'subscription',
    payment_method_types: ['card'],
    line_items: [{ price: input.priceId, quantity: 1 }, ...feeItems],
    // Both land on the plan view (view=manage). The bare page is the Finances
    // dashboard, which says nothing about the payment just made or abandoned.
    success_url: `${input.origin}/dashboard/billing?view=manage&success=1`,
    cancel_url: `${input.origin}/dashboard/billing?view=manage`,
    metadata: { family_id: input.familyId, plan: input.plan },
    subscription_data: { metadata: { family_id: input.familyId } },
    allow_promotion_codes: true,
  };
  // The one plan's yearly price is non-refundable; Checkout says so above the
  // pay button (lib/constants/single-plan.ts). A buyer in the EU/UK who asked
  // to start now is reminded of that too, and the request is recorded.
  const noRefundText = checkoutNoRefundText(input.plan);
  const waiverText = input.startNowAcknowledged ? WITHDRAWAL_WAIVER_CHECKOUT_TEXT : null;
  const submitText = [noRefundText, waiverText].filter(Boolean).join(' ');
  if (submitText) params.custom_text = { submit: { message: submitText } };
  if (input.startNowAcknowledged) {
    const record = { withdrawal_start_now: 'acknowledged', withdrawal_start_now_at: now.toISOString() };
    params.metadata = { ...params.metadata, ...record };
    params.subscription_data = { ...params.subscription_data, metadata: { ...params.subscription_data?.metadata, ...record } };
  }
  // Two concurrent requests that both found nothing open get ONE session from
  // Stripe. The sessions this call expired are part of the key, so a later
  // return to a plan whose session was expired starts a fresh one rather than
  // replaying the expired one. So is the fee line: the same key with different
  // parameters is an idempotency error from Stripe, not a session.
  const bucket = Math.floor(now.getTime() / IDEMPOTENCY_BUCKET_MS);
  const idempotencyKey = `bubaly-checkout-${createHash('sha256')
    .update([input.familyId, input.customerId, input.plan, input.priceId, bucket, noRefundText ? 'no-refund-note' : '', waiverText ? 'start-now' : '', ...expired, ...feeItems.map((item) => `fee:${item.price}`)].join('|'))
    .digest('hex').slice(0, 48)}`;
  const session = await stripe.checkout.sessions.create(params, { idempotencyKey });
  return { id: session.id, url: session.url, reused: false };
}
