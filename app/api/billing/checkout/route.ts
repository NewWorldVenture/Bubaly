import { NextRequest, NextResponse } from 'next/server';
import { getTranslations } from '@/lib/i18n/server';
import { requireUserContext } from '@/lib/supabase/auth';
import { createServer, createServiceClient } from '@/lib/supabase/server';
import { stripeFromKey, STRIPE_PLANS } from '@/lib/stripe';
import { buyerNeedsWithdrawalConsent, requestCountry, WITHDRAWAL_CONSENT_CODE } from '@/lib/billing/withdrawal-consent';
import { canonicalStripePlan, isStripePlanKey, verifyStripePlanPrice } from '@/lib/billing/price-catalog';
import { rememberStripeCustomer } from '@/lib/billing/customer-ref';
import { getStripeSettings, effectiveSecretKey } from '@/lib/stripe/settings';
import { isAdmin } from '@/lib/constants/roles';
import { canChangeSubscriptionInPlace, isPurchasablePlan } from '@/lib/billing/plans';
import { reviewBillingPath } from '@/lib/billing/review-selection';
import { enforceRequestRateLimit } from '@/lib/server/request-rate-limit';
import { readBoundedRequestJson } from '@/lib/server/bounded-request-body';
import { refuseWithoutBillingStepUp } from '@/lib/billing/route-step-up';
import { readFamilySubscription } from '@/lib/billing/subscription-row';
import { createFamilyStripeCustomer, createSubscriptionCheckout, stripeCustomerHasLiveSubscription } from '@/lib/billing/subscription-checkout';

const MAX_BILLING_REQUEST_BYTES = 4_096;

export async function POST(req: NextRequest) {
  const t = await getTranslations();
  try {
    const ctx = await requireUserContext();
    // PAY-3: only a family admin (parent) may start a paid subscription — the
    // same gate change-plan/cancel already enforce.
    if (!isAdmin(ctx.active.role)) {
      return NextResponse.json({ error: t('checkout.onlyAParentCanStart') }, { status: 403 });
    }
    const stepUp = await refuseWithoutBillingStepUp(ctx, t);
    if (stepUp) return stepUp;
    // A closed account is locked whatever it pays (computeEntitlement), so a
    // subscription started here bills a family that cannot use it. Reopening
    // is the way back; a billing tab left open, or a second parent, is not.
    if (ctx.active.family.closed_at) {
      return NextResponse.json({ error: t('accountClosedGate.yourAccountIsClosed'), code: 'account_closed' }, { status: 403 });
    }
    const familyId = ctx.active.familyId;
    const supabase = await createServer();

    const body = await readBoundedRequestJson(req, MAX_BILLING_REQUEST_BYTES);
    if (!body.ok) {
      return NextResponse.json(
        { error: body.reason === 'too_large' ? 'Request body too large.' : 'Invalid request body.' },
        { status: body.reason === 'too_large' ? 413 : 400 },
      );
    }
    const { plan, startNow } = (body.value && typeof body.value === 'object' ? body.value : {}) as { plan?: unknown; startNow?: unknown };
    if (!isStripePlanKey(plan)) return NextResponse.json({ error: t('checkout.invalidPlan') }, { status: 400 });
    // One-plan mode (lib/constants/single-plan.ts) no longer sells Family Basic.
    if (!isPurchasablePlan(canonicalStripePlan(plan))) return NextResponse.json({ error: t('checkout.invalidPlan') }, { status: 400 });
    const priceId = STRIPE_PLANS[plan];
    if (!priceId) return NextResponse.json({ error: t('checkout.invalidPlan') }, { status: 400 });
    // EU/EEA and UK buyers ask to start inside their 14-day cancellation period
    // before paying for the one plan (lib/billing/withdrawal-consent.ts).
    const askedToStartNow = buyerNeedsWithdrawalConsent(requestCountry(req.headers));
    if (askedToStartNow && startNow !== true) {
      return NextResponse.json({ error: t('withdrawalConsent.required'), code: WITHDRAWAL_CONSENT_CODE }, { status: 400 });
    }

    // Super Admin → Stripe Setup first, then the environment. With neither,
    // stripeFromKey threw and the catch below answered a generic 500.
    const stripeSettings = await getStripeSettings();
    const secretKey = effectiveSecretKey(stripeSettings);
    if (!secretKey) return NextResponse.json({ error: t('checkout.billingIsNotSetUp') }, { status: 503 });
    const stripe = stripeFromKey(secretKey);

    const limited = await enforceRequestRateLimit(supabase, `billing:checkout:${familyId}:${ctx.user.id}`, { limit: 10 });
    if (!limited.ok) return NextResponse.json(
      { error: t('checkout.tooManyBillingRequestsPlease') },
      { status: 429, headers: { 'Retry-After': String(limited.retryAfter) } },
    );

    if (!await verifyStripePlanPrice(stripe, plan, priceId)) {
      console.error('[billing-checkout] Configured Stripe price is unavailable or does not match the plan');
      return NextResponse.json({ error: t('checkout.billingAccountStatusIsTemporarily') }, { status: 503 });
    }

    // Get or create Stripe customer
    const { data: existing, error: existingError } = await supabase
      .from('billing_customers')
      .select('customer_ref')
      .eq('family_id', familyId)
      .maybeSingle();
    if (existingError) {
      console.error('[billing-checkout] Billing customer read failed', existingError);
      return NextResponse.json({ error: t('checkout.billingAccountStatusIsTemporarily') }, { status: 503 });
    }

    // Checkout STARTS a subscription. A family that already has a live one
    // (Basic, tapping a Plus feature in the upgrade modal) got a SECOND
    // subscription here, billed alongside the first, and the two then
    // overwrote each other's row in the webhook, so cancelling either could
    // mark the family canceled while it was still paying for the other. A
    // plan change belongs to change-plan, which updates the live subscription
    // in place after the billing review. The local row can trail the webhook
    // by seconds, so a known Stripe customer is also asked directly.
    const { data: localSub, error: localSubError } = await readFamilySubscription(() => supabase
      .from('subscriptions').select('status, provider_ref').eq('family_id', familyId));
    if (localSubError) {
      console.error('[billing-checkout] Subscription read failed', localSubError);
      return NextResponse.json({ error: t('checkout.billingAccountStatusIsTemporarily') }, { status: 503 });
    }
    let live = canChangeSubscriptionInPlace(localSub);
    if (!live && existing?.customer_ref) {
      live = await stripeCustomerHasLiveSubscription(stripe, existing.customer_ref);
    }
    if (live) {
      return NextResponse.json(
        { error: t('checkout.alreadySubscribed'), code: 'subscription_exists', review: reviewBillingPath(canonicalStripePlan(plan)) },
        { status: 409 },
      );
    }

    let customerId = existing?.customer_ref ?? null;

    if (!customerId) {
      const customer = await createFamilyStripeCustomer(stripe, {
        familyId, userId: ctx.user.id, email: ctx.user.email, name: ctx.active.family.name,
      });
      customerId = customer.id;

      // The customer id comes from Stripe's own response and the family from
      // requireUserContext above, so this write is server-decided end to end.
      // It goes through the service client because 0300 took the client's write
      // grant away: billing_customers chooses whose Stripe portal opens, and
      // that is not a row a browser should be able to PATCH.
      // rememberStripeCustomer owns the conflict target; see lib/billing/customer-ref.
      const written = await rememberStripeCustomer(createServiceClient(), familyId, customerId);
      if (!written.ok) {
        console.error('[billing-checkout] Billing customer write failed', written.error);
        return NextResponse.json({ error: t('checkout.couldNotSaveTheBilling') }, { status: 503 });
      }
      customerId = written.customerRef;
    }

    // PAY-5: build success/cancel URLs from the trusted configured base, not the
    // caller-controlled Origin header (only fall back to it when unset in dev).
    const origin = process.env.NEXT_PUBLIC_APP_URL ?? req.headers.get('origin') ?? 'http://localhost:3000';

    // Reuses the family's open session for this plan (or expires the others)
    // and carries an idempotency key, so two tabs or a retry cannot leave two
    // payable sessions that each complete into a billed subscription.
    const session = await createSubscriptionCheckout(stripe, createServiceClient(), {
      familyId, customerId, priceId, plan, origin, settings: stripeSettings, startNowAcknowledged: askedToStartNow,
    });

    // Record the open checkout so the abandoned-checkout cron can follow up if
    // it's never completed. Best-effort: never block returning the checkout URL.
    // A reused session already has its row.
    if (!session.reused) {
      try {
        const { error: trackingError } = await createServiceClient().from('checkout_sessions').insert({
          session_id: session.id,
          family_id: familyId,
          email: ctx.user.email ?? null,
          name: ctx.active.family.name ?? null,
          plan,
          status: 'pending',
        });
        if (trackingError) console.error('[billing-checkout] Checkout tracking write failed', trackingError);
      } catch (error) {
        console.error('[billing-checkout] Checkout tracking write failed', error);
      }
    }

    return NextResponse.json({ url: session.url });
  } catch (err) {
    console.error('Checkout error:', err);
    return NextResponse.json({ error: t('checkout.couldNotCreateCheckoutSession') }, { status: 500 });
  }
}
