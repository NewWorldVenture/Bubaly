import { NextRequest, NextResponse } from 'next/server';
import type Stripe from 'stripe';
import { SOURCE_MESSAGES, translate } from '@/lib/i18n/messages';
import { createServiceClient } from '@/lib/supabase/server';
import { readAll } from '@/lib/supabase/read-all';
import { hasCronAuthorization } from '@/lib/server/cron-auth';
import { sendEmail } from '@/lib/server/email';
import { stripeFromKey } from '@/lib/stripe';
import { resolveStripeSecretKey } from '@/lib/stripe/settings';
import { isSinglePlanMode } from '@/lib/constants/single-plan';
import {
  RENEWAL_NOTICE_METADATA_KEY,
  decideRenewalNotice,
  formatRenewalAmount,
  formatRenewalDate,
  renewalNoticeEmail,
  renewalNoticeIdempotencyKey,
  renewalNoticeWindow,
} from '@/lib/billing/renewal-notice';

export const runtime = 'nodejs';
export const maxDuration = 120;

// The notice a yearly Bubaly subscriber gets about 30 days before their plan
// renews (lib/billing/renewal-notice.ts says why 30, and why never later than
// 15). Bubaly's own subscriptions only: the rows come from Bubaly's database,
// and Stripe is asked about each one by its own id, so no other product on the
// same Stripe account is ever read or mailed.
//
// Off until the one plan is on (isSinglePlanMode), because the no-refund yearly
// plan is what the notice is for.
//
// Idempotent under the mirrored schedule: a renewal already noticed is skipped
// from the stamp on the Stripe subscription, and the stamp is claimed before the
// send; two runs that both read no stamp send under one idempotency key, which
// the provider folds into one email (dedupe within its 24 hours, far longer than
// the gap between a Vercel and a GitHub run of the same slot).

const LOCALE = 'en-US';
const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);

function priceOf(sub: Stripe.Subscription): Stripe.Price | null {
  const items = sub.items?.data ?? [];
  return items.length === 1 ? items[0].price : null;
}

function periodEndOf(sub: Stripe.Subscription): number | null {
  const items = sub.items?.data ?? [];
  return items.length === 1 ? (items[0].current_period_end ?? null) : null;
}

function customerEmail(customer: Stripe.Subscription['customer']): string | null {
  if (!customer || typeof customer === 'string' || ('deleted' in customer && customer.deleted)) return null;
  return (customer as Stripe.Customer).email?.trim() || null;
}

export async function GET(req: NextRequest) {
  if (!hasCronAuthorization(req)) {
    return NextResponse.json({ error: t('renewalNotice.unauthorized') }, { status: 401 });
  }
  if (!isSinglePlanMode()) {
    return NextResponse.json({ ok: true, skipped: 'single_plan_off' });
  }

  const resolved = await resolveStripeSecretKey();
  if (resolved.status !== 'resolved') {
    // No key means no Stripe to ask; an unreadable one is a failure to see.
    if (resolved.status === 'none') return NextResponse.json({ ok: true, skipped: 'billing_not_set_up' });
    console.error('Renewal notices: Stripe settings unreadable:', resolved.error);
    return NextResponse.json({ error: t('renewalNotice.failed') }, { status: 502 });
  }
  const stripe = stripeFromKey(resolved.key);

  // Candidates from Bubaly's own rows: yearly plans, active, not cancelling,
  // renewing inside the window. Stripe is the authority on each one below; the
  // row only narrows who is asked.
  const now = Date.now();
  const window = renewalNoticeWindow(now);
  const admin = createServiceClient();
  const { rows, error } = await readAll<{ id: string; provider_ref: string | null }>((from, to) => admin
    .from('subscriptions')
    .select('id, provider_ref')
    .eq('status', 'active')
    .eq('cancel_at_period_end', false)
    .like('plan', '%annual')
    .not('provider_ref', 'is', null)
    .gte('current_period_end', new Date(window.from - 24 * 60 * 60 * 1000).toISOString())
    .lte('current_period_end', new Date(window.to + 24 * 60 * 60 * 1000).toISOString())
    .order('id')
    .range(from, to));
  if (error) {
    console.error('Renewal notices: subscription read failed:', error);
    return NextResponse.json({ error: t('renewalNotice.failed') }, { status: 502 });
  }

  const baseUrl = (process.env.NEXT_PUBLIC_APP_URL ?? 'https://www.bubaly.com').replace(/\/+$/, '');
  const billingUrl = `${baseUrl}/dashboard/billing`;
  let sent = 0;
  let already = 0;
  let skipped = 0;
  let failed = 0;

  for (const row of rows ?? []) {
    const ref = row.provider_ref;
    if (!ref) continue;
    try {
      const sub = await stripe.subscriptions.retrieve(ref, { expand: ['customer', 'items.data.price'] });
      const price = priceOf(sub);
      const periodEnd = periodEndOf(sub);
      const stamp = sub.metadata?.[RENEWAL_NOTICE_METADATA_KEY] ?? null;
      const decision = decideRenewalNotice({
        status: sub.status,
        cancelAtPeriodEnd: Boolean(sub.cancel_at_period_end || sub.cancel_at),
        interval: price?.recurring?.interval ?? null,
        periodEnd,
        alreadySentFor: stamp,
      }, now);
      if (!decision.send) {
        if (decision.reason === 'already_sent') already += 1; else skipped += 1;
        continue;
      }
      const to = customerEmail(sub.customer);
      if (!to || !price || price.unit_amount === null || periodEnd === null) {
        failed += 1;
        console.error(`Renewal notice for ${sub.id} has no address or price to send.`);
        continue;
      }
      const quantity = sub.items.data[0].quantity ?? 1;
      const email = renewalNoticeEmail(t as (k: string, v?: Record<string, string>) => string, {
        date: formatRenewalDate(periodEnd, LOCALE),
        amount: formatRenewalAmount(price.unit_amount * quantity, price.currency, LOCALE),
        billingUrl,
      });

      // Claimed before the send, so a second run reads the stamp and stops.
      await stripe.subscriptions.update(sub.id, { metadata: { [RENEWAL_NOTICE_METADATA_KEY]: decision.renewalKey } });
      const result = await sendEmail({
        to,
        subject: email.subject,
        html: email.html,
        idempotencyKey: renewalNoticeIdempotencyKey(sub.id, decision.renewalKey),
      });
      // A skipped send (no mail key in this environment) is not a sent notice:
      // count it as not sent and hand the claim back, like any other miss.
      if (result.ok && !result.skipped) {
        sent += 1;
      } else {
        failed += 1;
        console.error(`Renewal notice for ${sub.id} did not go out:`, result.ok ? 'email sending is switched off' : result.reason);
        // Hand the claim back so the next run tries again inside the window.
        await stripe.subscriptions.update(sub.id, { metadata: { [RENEWAL_NOTICE_METADATA_KEY]: stamp ?? '' } })
          .catch((e) => console.error(`Renewal notice claim for ${sub.id} could not be handed back:`, e));
      }
    } catch (e) {
      failed += 1;
      console.error(`Renewal notice for ${ref} failed:`, e);
    }
  }

  const ok = failed === 0;
  return NextResponse.json(
    { ok, candidates: (rows ?? []).length, sent, already, skipped, failed },
    { status: ok ? 200 : 502 },
  );
}
