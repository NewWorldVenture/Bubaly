import { NextRequest, NextResponse } from 'next/server';
import { getTranslations } from '@/lib/i18n/server';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { createServiceClient } from '@/lib/supabase/server';
import { isMissingFunctionError } from '@/lib/supabase/errors';
import { fireAutomationEvent } from '@/lib/marketing/automation-events';
import { eventSubjectKey, isEventTrigger } from '@/lib/marketing/automation-triggers';
import { readBoundedRequestText } from '@/lib/server/bounded-request-body';
import { configuredSecret } from '@/lib/server/configured-secret';
import { deliverResendInbound, type ResendReceivedEmail } from '@/lib/contact-center/resend-inbound';
import { fetchWithDeadline } from '@/lib/server/fetch-with-deadline';

export const runtime = 'nodejs';

// Resend event type → our event-driven automation trigger.
const EVENT_TRIGGER: Record<string, 'email_opened' | 'email_clicked'> = {
  'email.opened': 'email_opened',
  'email.clicked': 'email_clicked',
};

// Verify a Svix-signed webhook (Resend uses Svix). Returns true only on a valid
// signature against RESEND_WEBHOOK_SECRET (whsec_...).
function verify(body: string, headers: Headers, nowMs = Date.now()): boolean {
  // A value copied from .env.example is no secret: anyone can sign with it.
  const secret = configuredSecret(process.env.RESEND_WEBHOOK_SECRET);
  if (!secret) return false;
  const id = headers.get('svix-id');
  const ts = headers.get('svix-timestamp');
  const sigHeader = headers.get('svix-signature');
  if (!id || !ts || !sigHeader) return false;

  const timestampSeconds = Number(ts);
  if (!Number.isFinite(timestampSeconds) || Math.abs(nowMs / 1000 - timestampSeconds) > 300) return false;

  let expected: string;
  try {
    const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
    const signed = `${id}.${ts}.${body}`;
    expected = createHmac('sha256', key).update(signed).digest('base64');
  } catch {
    return false;
  }
  // Header is space-separated "v1,<sig>" pairs.
  return sigHeader.split(' ').some((part) => {
    const sig = part.split(',')[1];
    if (!sig) return false;
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    return a.length === b.length && timingSafeEqual(a, b);
  });
}

/** Read a received message back from Resend's Receiving API (the webhook carries only metadata). */
async function fetchReceivedEmail(emailId: string): Promise<ResendReceivedEmail | null> {
  const key = process.env.RESEND_API_KEY;
  if (!key) throw new Error('RESEND_API_KEY is not set');
  const res = await fetchWithDeadline(
    `https://api.resend.com/emails/receiving/${encodeURIComponent(emailId)}`,
    { method: 'GET', headers: { authorization: `Bearer ${key}` } },
    15_000,
  );
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Received email read failed: ${res.status}`);
  return (await res.json()) as ResendReceivedEmail;
}

/**
 * An `email.received` event: bubaly.com's MX points at Resend, so every
 * family's address (and every member bot's) arrives here, and is handed to the
 * Contact Center's own inbound route under its shared secret. See
 * lib/contact-center/resend-inbound.ts.
 */
async function handleReceivedEmail(data: unknown): Promise<void> {
  const emailId = data && typeof data === 'object' ? (data as { email_id?: unknown }).email_id : undefined;
  if (typeof emailId !== 'string' || !emailId) return;
  const secret = process.env.CONTACT_CENTER_INBOUND_SECRET;
  // Loaded only for received mail, so delivery-status events never pull in the
  // Contact Center's pipeline.
  const [{ POST: contactCenterEmail }, { sendEmail }] = await Promise.all([
    import('@/app/api/contact-center/email/route'),
    import('@/lib/server/email'),
  ]);
  const outcome = await deliverResendInbound(emailId, {
    fetchEmail: fetchReceivedEmail,
    handOff: async (fields) => {
      const res = await contactCenterEmail(new NextRequest('https://www.bubaly.com/api/contact-center/email', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(secret ? { 'x-inbound-secret': secret } : {}) },
        body: JSON.stringify(fields),
      }));
      return { status: res.status };
    },
    forward: async (args) => (await sendEmail(args)).ok,
    forwards: process.env.INBOUND_EMAIL_FORWARDS,
  });
  if (outcome.skipped.length) console.warn('[resend webhook] received email not filed', { emailId, skipped: outcome.skipped.length });
}

/**
 * How many times a counter write may lose its compare-and-set before the event
 * is failed back to the provider. Contention here is between webhook deliveries
 * for one campaign, so a handful of retries clears any realistic burst, while an
 * unbounded loop would spin for as long as the send lasts.
 */
const COUNTER_ATTEMPTS = 8;

const FIELD: Record<string, 'opens' | 'clicks' | 'bounces' | 'unsubscribes'> = {
  'email.opened': 'opens',
  'email.clicked': 'clicks',
  'email.bounced': 'bounces',
  'email.complained': 'unsubscribes',
};

/**
 * Whether an email.clicked event is a click on the mail's own Unsubscribe link.
 * That click is an opt-out, not engagement: it must never start an
 * email_clicked workflow ("thanks for clicking"). The opt-out row is written by
 * the browser's GET of the same link, which Resend's webhook can outrun, so the
 * suppression check alone does not stop that mail.
 */
function clickedUnsubscribe(data: unknown): boolean {
  const click = data && typeof data === 'object' ? (data as { click?: unknown }).click : undefined;
  const link = click && typeof click === 'object' ? (click as { link?: unknown }).link : undefined;
  if (typeof link !== 'string' || !link) return false;
  try {
    return new URL(link).pathname.replace(/\/+$/, '') === '/api/marketing/unsubscribe';
  } catch {
    return false;
  }
}

const eventSchema = z.object({
  type: z.string().min(1),
  data: z.object({
    // Resend webhooks use a record; retain the array shape accepted by older
    // callbacks/fixtures, which matches the outbound email API's tag format.
    tags: z.union([z.record(z.string(), z.string()), z.array(z.object({ name: z.string(), value: z.string() }))]).optional(),
    to: z.union([z.string().trim().min(1), z.array(z.string().trim().min(1))]).optional(),
  }).passthrough().optional(),
}).passthrough().refine((event) => {
  if (event.type !== 'email.bounced' && event.type !== 'email.complained') return true;
  const recipients = event.data?.to;
  return typeof recipients === 'string' || (Array.isArray(recipients) && recipients.length > 0);
}, 'A suppression event must identify at least one recipient.');

export async function POST(req: NextRequest) {
  const tr = await getTranslations();
  const boundedBody = await readBoundedRequestText(req, 256_000);
  if (!boundedBody.ok) return NextResponse.json({ error: boundedBody.reason === 'too_large' ? 'Payload too large' : 'Unable to read payload' }, { status: boundedBody.reason === 'too_large' ? 413 : 400 });
  const body = boundedBody.text;
  if (!verify(body, req.headers)) {
    return NextResponse.json({ error: tr('resend.invalidSignature') }, { status: 401 });
  }

  const svixId = req.headers.get('svix-id')!;

  let payload: unknown;
  try {
    payload = JSON.parse(body);
  } catch {
    return NextResponse.json({ error: tr('resend.badPayload') }, { status: 400 });
  }
  const parsed = eventSchema.safeParse(payload);
  if (!parsed.success) return NextResponse.json({ error: tr('resend.badPayload') }, { status: 400 });
  const event = parsed.data;

  const supabase = createServiceClient();
  const retry = () => NextResponse.json(
    { error: tr('resend.webhookStorageUnavailable') },
    { status: 503, headers: { 'Retry-After': '30' } },
  );
  const { data: prior, error: priorError } = await supabase
    .from('resend_webhook_events')
    .select('status, received_at')
    .eq('svix_id', svixId)
    .maybeSingle();
  if (priorError) return retry();

  const priorAge = prior?.received_at ? Date.now() - new Date(prior.received_at).getTime() : 0;
  if (prior?.status === 'processed') {
    return NextResponse.json({ received: true, duplicate: true });
  }
  // A second delivery cannot know whether an active worker will finish. A 200
  // here makes the provider abandon retries even if that worker has failed.
  if (prior?.status === 'processing' && priorAge < 10 * 60_000) return retry();

  // The existing receipt timestamp also identifies the claim owner. Advance it
  // even for a retry in the same millisecond, so an older worker cannot release
  // or finalize a newer claim. No additional database columns are required.
  const previousReceivedAt = prior ? new Date(prior.received_at).getTime() : 0;
  const receivedAt = new Date(Math.max(Date.now(), previousReceivedAt + 1)).toISOString();

  if (prior) {
    const { data: claimed, error: claimError } = await supabase
      .from('resend_webhook_events')
      .update({ status: 'processing', received_at: receivedAt, processed_at: null, error: null })
      .eq('svix_id', svixId)
      .eq('status', prior.status)
      .eq('received_at', prior.received_at)
      .select('svix_id').maybeSingle();
    if (claimError || !claimed) return retry();
  } else {
    const { error: insertError } = await supabase.from('resend_webhook_events').insert({
      svix_id: svixId,
      event_type: event.type,
      status: 'processing',
      received_at: receivedAt,
    });
    // A unique conflict is another worker's claim, not proof of completion.
    if (insertError) return retry();
  }

  try {
    if (event.type === 'email.received') await handleReceivedEmail(event.data);

    const field = FIELD[event.type];
    const tags = event.data?.tags;
    const campaignId = Array.isArray(tags) ? tags.find((t) => t.name === 'campaign')?.value : tags?.campaign;

    // Suppress first. This upsert is safe to repeat if a later counter or receipt
    // write fails; a metrics failure must never prevent the safety-critical
    // bounce/complaint suppression from being attempted.
    if (event.type === 'email.bounced' || event.type === 'email.complained') {
      const tos = Array.isArray(event.data?.to) ? event.data!.to : event.data?.to ? [event.data.to] : [];
      const reason = event.type === 'email.bounced' ? 'bounce' : 'complaint';
      for (const to of tos) {
        const { error: suppressionError } = await supabase.from('marketing_suppressions')
          .upsert({ email: String(to).toLowerCase(), reason, campaign_id: campaignId ?? null });
        if (suppressionError) throw new Error('Suppression persistence failed');
      }
    }

    if (field && campaignId) {
      // Once per EVENT (0441): the database marks this receipt and increments the
      // counter in one transaction, and only for the worker holding the claim. A
      // retry of an event that was counted — finalisation failed, the claim was
      // released, the provider sent it again — finds the marker and counts
      // nothing, which is the double count EMAIL-002 left open. The increment is
      // done in SQL, so the concurrent lost update below cannot happen either.
      const { data: outcome, error: counterRpcError } = await supabase.rpc('apply_resend_campaign_counter', {
        p_svix_id: svixId, p_received_at: receivedAt, p_campaign_id: campaignId, p_field: field,
      });
      if (!counterRpcError) {
        // Another worker took the claim since; it owns the event now.
        if (outcome === 'claim_lost') throw new Error('Counter persistence failed');
      } else if (!isMissingFunctionError(counterRpcError)) {
        throw new Error('Counter persistence failed');
      } else {
      // A database without 0441 keeps the compare-and-set loop — correct under
      // concurrency, though a failed finalisation can still count an event twice.
      //
      // Read-modify-write loses an event whenever two land for the same campaign
      // at once: both workers read 5, both write 6, and one open or click never
      // happened as far as the campaign is concerned. The claim above serialises
      // by svix_id — one EVENT — not by campaign, so concurrent events for one
      // campaign are the ordinary case during a send, not a rare race.
      //
      // The write is therefore conditional on the value that was read. If another
      // worker moved the counter first no row matches, and this re-reads and
      // tries again from the value that worker left behind.
      let applied = false;
      let campaignExists = true;
      for (let attempt = 0; attempt < COUNTER_ATTEMPTS && !applied && campaignExists; attempt += 1) {
        const { data: row, error: campaignReadError } = await supabase
          .from('marketing_email_campaigns').select(field).eq('id', campaignId).maybeSingle();
        if (campaignReadError) throw new Error('Campaign lookup failed');
        if (!row) { campaignExists = false; break; }
        const stored = (row as Record<string, number | null>)[field] ?? null;
        const guarded = supabase.from('marketing_email_campaigns')
          .update({ [field]: (stored ?? 0) + 1 } as never).eq('id', campaignId);
        // A never-counted column is NULL, and eq(field, 0) does not match NULL.
        const { data: updated, error: counterError } = await (stored === null
          ? guarded.is(field, null)
          : guarded.eq(field, stored)).select('id').maybeSingle();
        if (counterError) throw new Error('Counter persistence failed');
        applied = !!updated;
      }
      // Losing every attempt is sustained contention, not a missing campaign, so
      // fail the claim and let the provider retry rather than drop the event.
      if (campaignExists && !applied) throw new Error('Counter persistence failed');
      }
    }

    // Engagement workflows retain their existing best-effort contract. Their
    // own durable workflow/subject key prevents repeated completed runs.
    const trigger = EVENT_TRIGGER[event.type];
    // Only an open or a click on CAMPAIGN mail (tagged by lib/marketing/send.ts)
    // is marketing engagement. Every Bubaly email comes from the same sender and
    // account with tracking on, so an untagged event used to enrol whoever
    // opened a family invite, a digest or any other transactional mail — a teen
    // invited by email who never signed up, a caregiver — in a marketing
    // workflow.
    if (trigger && isEventTrigger(trigger) && campaignId && !(trigger === 'email_clicked' && clickedUnsubscribe(event.data))) {
      const recipient = Array.isArray(event.data?.to) ? event.data?.to[0] : event.data?.to;
      if (recipient) {
        try {
          await fireAutomationEvent(supabase, {
            trigger,
            email: String(recipient).toLowerCase(),
            subjectKey: eventSubjectKey(trigger, [campaignId, String(recipient)]),
            context: { campaignId },
          });
        } catch {
          console.error('[resend webhook] engagement automation failed');
        }
      }
    }

    const { data: processed, error: processedError } = await supabase.from('resend_webhook_events')
      .update({ status: 'processed', processed_at: new Date().toISOString(), error: null })
      .eq('svix_id', svixId).eq('status', 'processing').eq('received_at', receivedAt)
      .select('svix_id').maybeSingle();
    if (processedError || !processed) throw new Error('Webhook finalization failed');
    return NextResponse.json({ received: true });
  } catch {
    // Release only our own unfinished claim. If this write also fails, a retry
    // still receives 503 while the claim is active and can reclaim it when stale.
    try {
      const { data: released, error: releaseError } = await supabase.from('resend_webhook_events')
        .update({ status: 'error', processed_at: null, error: 'Webhook processing failed' })
        .eq('svix_id', svixId).eq('status', 'processing').eq('received_at', receivedAt)
        .select('svix_id').maybeSingle();
      if (releaseError || !released) console.error('[resend webhook] failed claim was not released');
    } catch {
      console.error('[resend webhook] failed claim was not released');
    }
    return retry();
  }
}
