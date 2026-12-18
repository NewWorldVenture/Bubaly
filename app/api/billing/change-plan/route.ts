import { NextRequest, NextResponse } from 'next/server';
import { getTranslations } from '@/lib/i18n/server';
import { getUserContext, requireUserContext, type UserContext } from '@/lib/supabase/auth';
import { createServer, createServiceClient } from '@/lib/supabase/server';
import { wroteNoRows } from '@/lib/supabase/errors';
import { stripeFromKey, STRIPE_PLANS } from '@/lib/stripe';
import { getStripeSettings, effectiveSecretKey } from '@/lib/stripe/settings';
import { isAdmin } from '@/lib/constants/roles';
import { canChangeSubscriptionInPlace, isPurchasablePlan, slugToStripePlan } from '@/lib/billing/plans';
import { canonicalStripePlan, isStripePlanKey, verifyStripePlanPrice } from '@/lib/billing/price-catalog';
import { rememberStripeCustomer } from '@/lib/billing/customer-ref';
import { enforceRequestRateLimit } from '@/lib/server/request-rate-limit';
import { readBoundedRequestJson } from '@/lib/server/bounded-request-body';
import { buyerNeedsWithdrawalConsent, requestCountry, WITHDRAWAL_CONSENT_CODE } from '@/lib/billing/withdrawal-consent';
import { refuseWithoutBillingStepUp } from '@/lib/billing/route-step-up';
import { readFamilySubscription } from '@/lib/billing/subscription-row';
import type { Tables } from '@/lib/database.types';
import { reviewBillingPath } from '@/lib/billing/review-selection';
import { createFamilyStripeCustomer, createSubscriptionCheckout, stripeCustomerHasLiveSubscription } from '@/lib/billing/subscription-checkout';

const MAX_BILLING_REQUEST_BYTES = 4_096;

export const runtime = 'nodejs';

/**
 * Self-serve plan change: upgrade/downgrade tier or switch monthly↔annual.
 * If the family already has a live Stripe subscription we update its price in
 * place (prorated) — no second subscription, no portal round-trip. If they're on
 * Free we fall back to Checkout. Family admins (parents) only.
 */
export async function POST(req: NextRequest) {
  const t = await getTranslations();
  try {
    const body = await readBoundedRequestJson(req, MAX_BILLING_REQUEST_BYTES);
    if (!body.ok) {
      return NextResponse.json(
        { error: body.reason === 'too_large' ? 'Request body too large.' : 'Invalid request body.' },
        { status: body.reason === 'too_large' ? 413 : 400 },
      );
    }
    const payload = body.value && typeof body.value === 'object' ? body.value : {};
    const { plan, expectedUserId, expectedFamilyId, startNow } = payload as { plan?: unknown; expectedUserId?: unknown; expectedFamilyId?: unknown; startNow?: unknown };
    const assertedContext = Object.prototype.hasOwnProperty.call(payload, 'expectedUserId') || Object.prototype.hasOwnProperty.call(payload, 'expectedFamilyId');
    let ctx: UserContext;
    if (assertedContext) {
      if (typeof expectedUserId !== 'string' || !expectedUserId || typeof expectedFamilyId !== 'string' || !expectedFamilyId) {
        return NextResponse.json({ error: t('billingReview.contextChanged') }, { status: 400 });
      }
      // A review must not provision a family/trial for another account. Resolve
      // membership without the provisioning fallback in requireUserContext.
      let fresh: Awaited<ReturnType<typeof getUserContext>>;
      try { fresh = await getUserContext(); }
      catch {
        return NextResponse.json({ error: t('changePlan.subscriptionStatusIsTemporarilyUnavailable') }, { status: 503 });
      }
      if (!fresh || 'needsFamily' in fresh || expectedUserId !== fresh.user.id) {
        return NextResponse.json({ error: t('billingReview.contextChanged') }, { status: 409 });
      }
      // Ordinary navigation may fall back after a preference-read failure. A
      // paid review requires an authoritative active-family choice instead.
      let preferredFamilyId: string | null | undefined;
      try {
        const db = await createServer();
        const { data: preference, error } = await db.from('user_preferences').select('active_family_id').eq('user_id', fresh.user.id).maybeSingle();
        if (error) throw error;
        preferredFamilyId = preference?.active_family_id;
      } catch {
        return NextResponse.json({ error: t('changePlan.subscriptionStatusIsTemporarilyUnavailable') }, { status: 503 });
      }
      const active = preferredFamilyId
        ? fresh.memberships.find(membership => membership.familyId === preferredFamilyId)
        : fresh.memberships.length === 1 ? fresh.memberships[0] : undefined;
      if (!active || expectedFamilyId !== active.familyId) {
        return NextResponse.json({ error: t('billingReview.contextChanged') }, { status: 409 });
      }
      ctx = { ...fresh, active };
    } else {
      ctx = await requireUserContext();
    }
    if (!isAdmin(ctx.active.role)) {
      return NextResponse.json({ error: t('changePlan.onlyAParentCanChange') }, { status: 403 });
    }
    const stepUp = await refuseWithoutBillingStepUp(ctx, t);
    if (stepUp) return stepUp;
    // Closing set the subscription to end at period end. An in-place change
    // clears that (cancel_at_period_end: false) and a Checkout starts a new
    // one, either way billing a family the close locked. Reopen first; the
    // reopen resumes what the close set to end.
    if (ctx.active.family.closed_at) {
      return NextResponse.json({ error: t('accountClosedGate.yourAccountIsClosed'), code: 'account_closed' }, { status: 403 });
    }
    const familyId = ctx.active.familyId;
    if (!isStripePlanKey(plan)) {
      return NextResponse.json({ error: t('changePlan.invalidPlan') }, { status: 400 });
    }
    // One-plan mode (lib/constants/single-plan.ts) no longer sells Family Basic.
    if (!isPurchasablePlan(canonicalStripePlan(plan))) {
      return NextResponse.json({ error: t('changePlan.invalidPlan') }, { status: 400 });
    }
    const priceId = STRIPE_PLANS[plan];
    if (!priceId) return NextResponse.json({ error: t('changePlan.thatPlanIsNotConfigured') }, { status: 400 });

    const supabase = await createServer();
    const limited = await enforceRequestRateLimit(supabase, `billing:change-plan:${familyId}:${ctx.user.id}`, { limit: 10 });
    if (!limited.ok) return NextResponse.json(
      { error: t('changePlan.tooManyBillingRequestsPlease') },
      { status: 429, headers: { 'Retry-After': String(limited.retryAfter) } },
    );
    // The key checkout used: Super Admin → Stripe Setup first, then the
    // environment (getStripe() read only the environment).
    // The settings are kept, not just the key: a Checkout started here carries
    // the same service fee as one started by /api/billing/checkout.
    const stripeSettings = await getStripeSettings();
    const secretKey = effectiveSecretKey(stripeSettings);
    if (!secretKey) return NextResponse.json({ error: t('checkout.billingIsNotSetUp') }, { status: 503 });
    const stripe = stripeFromKey(secretKey);

    if (!await verifyStripePlanPrice(stripe, plan, priceId)) {
      console.error('[billing-change-plan] Configured Stripe price is unavailable or does not match the plan');
      return NextResponse.json({ error: t('changePlan.subscriptionStatusIsTemporarilyUnavailable') }, { status: 503 });
    }

    const { data: sub, error: subError } = await readFamilySubscription<Pick<Tables<'subscriptions'>, 'plan' | 'status' | 'provider_ref' | 'cancel_at_period_end'>>(() => supabase
      .from('subscriptions')
      .select('plan, status, provider_ref, cancel_at_period_end')
      .eq('family_id', familyId));
    if (subError) {
      console.error('[billing-change-plan] Subscription read failed', subError);
      return NextResponse.json({ error: t('changePlan.subscriptionStatusIsTemporarilyUnavailable') }, { status: 503 });
    }

    // In-place modification when a modifiable Stripe subscription exists.
    if (canChangeSubscriptionInPlace(sub)) {
      const stripeSub = await stripe.subscriptions.retrieve(sub.provider_ref);
      const item = stripeSub.items.data[0];
      const itemId = item?.id;
      if (!itemId) return NextResponse.json({ error: t('changePlan.noSubscriptionItemFound') }, { status: 409 });
      if (!canChangeSubscriptionInPlace({ status: stripeSub.status, provider_ref: stripeSub.id })) {
        return NextResponse.json({ error: t('changePlan.subscriptionStatusIsTemporarilyUnavailable') }, { status: 503 });
      }
      // A prior provider update can precede its local webhook. Read Stripe's
      // actual item before treating a retry as another paid subscription change.
      if (item.price.id === priceId && !stripeSub.cancel_at_period_end) {
        const providerUpdated = slugToStripePlan(sub.plan) !== canonicalStripePlan(plan) || sub.cancel_at_period_end;
        return NextResponse.json({ ok: true, changed: false, providerUpdated, providerRef: stripeSub.id,
          message: providerUpdated ? t('changePlan.stripeChangedThePlanBut') : 'You are already on this plan.' });
      }

      await stripe.subscriptions.update(sub.provider_ref, {
        items: [{ id: itemId, price: priceId }],
        proration_behavior: 'create_prorations',
        cancel_at_period_end: false, // changing plan clears any scheduled cancel
        metadata: { family_id: familyId },
      });

      // Optimistic local sync; the customer.subscription.updated webhook confirms.
      try {
        // As in the cancel route: Stripe has changed, and a sync matching no rows
        // is the situation the 503 below already names. Audit C1-S9-62.
        const { data: synced, error: syncError } = await createServiceClient()
          .from('subscriptions')
          .update({ cancel_at_period_end: false })
          .eq('family_id', familyId)
          .select('id');
        if (syncError) throw syncError;
        if (wroteNoRows(synced)) throw new Error('subscription sync matched no rows');
      } catch (syncError) {
        console.error('[billing-change-plan] Subscription sync write failed', syncError);
        return NextResponse.json({ error: t('changePlan.stripeChangedThePlanBut'), providerUpdated: true, providerRef: stripeSub.id }, { status: 503 });
      }

      return NextResponse.json({ ok: true, changed: true, mode: 'updated', providerRef: stripeSub.id });
    }

    // No live subscription (Free / canceled) → start Checkout.
    // EU/EEA and UK buyers ask to start inside their 14-day cancellation period
    // before paying for the one plan (lib/billing/withdrawal-consent.ts).
    const askedToStartNow = buyerNeedsWithdrawalConsent(requestCountry(req.headers));
    if (askedToStartNow && startNow !== true) {
      return NextResponse.json({ error: t('withdrawalConsent.required'), code: WITHDRAWAL_CONSENT_CODE }, { status: 400 });
    }
    const { data: bc, error: billingCustomerError } = await supabase
      .from('billing_customers')
      .select('customer_ref')
      .eq('family_id', familyId)
      .maybeSingle();
    if (billingCustomerError) {
      console.error('[billing-change-plan] Billing customer read failed', billingCustomerError);
      return NextResponse.json({ error: t('changePlan.billingAccountStatusIsTemporarily') }, { status: 503 });
    }

    // The local row can trail the webhook by seconds (or stay stale while a
    // webhook retries), so the known Stripe customer is asked directly before a
    // new subscription is started — the PAY-DOUBLE-001 guard checkout has.
    if (bc?.customer_ref && await stripeCustomerHasLiveSubscription(stripe, bc.customer_ref)) {
      return NextResponse.json(
        { error: t('checkout.alreadySubscribed'), code: 'subscription_exists', review: reviewBillingPath(canonicalStripePlan(plan)) },
        { status: 409 },
      );
    }

    let customerId = bc?.customer_ref ?? null;
    if (!customerId) {
      const customer = await createFamilyStripeCustomer(stripe, {
        familyId, userId: ctx.user.id, email: ctx.user.email, name: ctx.active.family.name,
      });
      customerId = customer.id;
      // Service client, per 0300 — see the note in app/api/billing/checkout.
      // rememberStripeCustomer owns the conflict target; see lib/billing/customer-ref.
      const written = await rememberStripeCustomer(createServiceClient(), familyId, customerId);
      if (!written.ok) {
        console.error('[billing-change-plan] Billing customer write failed', written.error);
        return NextResponse.json({ error: t('changePlan.couldNotSaveTheBilling') }, { status: 503 });
      }
      customerId = written.customerRef;
    }

    // PAY-5: trusted configured base first, not the caller-controlled Origin header.
    const origin = process.env.NEXT_PUBLIC_APP_URL ?? req.headers.get('origin') ?? 'http://localhost:3000';
    // The same session checkout starts: service fee included, the family's
    // open session reused, and an idempotency key on the create.
    const session = await createSubscriptionCheckout(stripe, createServiceClient(), {
      familyId, customerId, priceId, plan, origin, settings: stripeSettings, startNowAcknowledged: askedToStartNow,
    });

    if (!session.reused) {
      try {
        const { error: trackingError } = await createServiceClient().from('checkout_sessions').insert({
          session_id: session.id, family_id: familyId, email: ctx.user.email ?? null,
          name: ctx.active.family.name ?? null, plan, status: 'pending',
        });
        if (trackingError) console.error('[billing-change-plan] Checkout tracking write failed', trackingError);
      } catch (error) { console.error('[billing-change-plan] Checkout tracking write failed', error); }
    }

    return NextResponse.json({ ok: true, changed: false, mode: 'checkout', url: session.url });
  } catch (err) {
    console.error('change-plan error:', err);
    return NextResponse.json({ error: t('changePlan.couldNotChangeThePlan') }, { status: 500 });
  }
}
