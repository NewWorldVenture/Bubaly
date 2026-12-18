// Inbound-email webhook for a family's @bubaly.com address. An inbound-email
// provider (SendGrid Inbound Parse, Cloudflare Email Routing → webhook, Mailgun,
// etc.) POSTs each message here; we resolve the family by the recipient
// local-part, file it into the unified inbox, run the AI concierge, and (best
// effort) send a courteous auto-reply. Accepts multipart/form-data OR JSON.
//
// Anyone on the Internet can mail the address, so the concierge, the
// attachment extraction and the auto-reply are each budgeted, the reply goes
// only to a sender the headers allow, and it is marked automatic — see
// lib/contact-center/inbound-mail.ts for the rules and why (audit N1, N2, N6).
//
// Auth: fail-closed. Requires CONTACT_CENTER_INBOUND_SECRET, presented as the
// x-inbound-secret header, as the password of HTTP Basic credentials, or as
// ?key= (see `authorized`). Without the secret set it rejects every request, in
// every build, so the endpoint is never an open relay (SEC-002).

import { NextRequest, NextResponse } from 'next/server';
import { getTranslations } from '@/lib/i18n/server';
import { createServiceClient } from '@/lib/supabase/server';
import { settle } from '@/lib/supabase/settle';
import { readBoundedRequestFormData, readBoundedRequestText } from '@/lib/server/bounded-request-body';
import { familyReplySender, sendEmail } from '@/lib/server/email';
import { FROM_EMAIL } from '@/lib/email';
import { enforceRequestRateLimit } from '@/lib/server/request-rate-limit';
import { canonicalMailbox } from '@/lib/server/canonical-mailbox';
import { parseRecipientLocal, buildBubalyAddress } from '@/lib/contact-center/address';
import {
  AUTO_REPLY_HEADERS, DAY_MS, EMAIL_CONCIERGE_PER_FAMILY_PER_DAY, EMAIL_CONCIERGE_PER_SENDER_PER_DAY,
  EMAIL_REPLY_PER_FAMILY_PER_DAY, EMAIL_REPLY_PER_SENDER_PER_DAY, MAX_REPLY_SUBJECT,
  decideAutoReplyRecipient, parseSingleMailbox, withheldConcierge,
} from '@/lib/contact-center/inbound-mail';
import { safeContactText, safeSubjectText } from '@/lib/contact-center/text';
import {
  resolveFamilyByEmailLocalResult, getOrCreateChannelResult, recordOutboundMessage,
  routeInboundToPlanner, fileInboundPaperwork, familyScopedEmailRef,
} from '@/lib/contact-center/server';
import { finishEmailReply, reserveEmailReply } from '@/lib/contact-center/email-reply';
import { runConcierge } from '@/lib/contact-center/concierge';
import { routeMemberBotMessage } from '@/lib/contact-center/member-bots';
import { parseMemberRecipient } from '@/lib/contact-center/member-address';
// Aliased: this file already has a MAX_BODY, and it is a different limit —
// that one bounds the whole REQUEST (1 MB), this one bounds the body FIELD a
// receipt will accept (8 KB). Importing it unaliased silently swapped the
// second for the first, which is the same defect wearing a different hat.
import {
  MAX_ADDRESS, MAX_BODY as MAX_RECEIPT_BODY, MAX_PROVIDER_REF, MAX_SUBJECT,
  captureInboundWithUrgency, attemptUrgentDelivery,
} from '@/lib/contact-center/urgent-delivery';
import { resolveFamilyPlanLevel } from '@/lib/server/plan';
import { FAMILY_EMAIL_MIN_PLAN_LEVEL } from '@/lib/constants/plans';
// main gated its inline urgent SMS on shouldNotifyFamily(intent), which is
// routeInbound(intent) === 'escalate' and therefore exactly intent === 'urgent'.
// captureInboundWithUrgency makes that same call one level down — it mints an
// urgent receipt only when aiIntent is 'urgent' — and attemptUrgentDelivery
// carries the send, with a retry and a 503 instead of a swallowed catch. The
// decision did not move; the import did, so it is not re-added here.
import { fileEmailAttachments, MAX_MULTIPART_EMAIL_BYTES, type EmailAttachmentResult } from '@/lib/services/paperwork/email-attachments';
import { secretEquals } from '@/lib/server/secret-equals';

type Admin = ReturnType<typeof createServiceClient>;

/**
 * Whether this message may run the concierge (one model call) and have its
 * attachments extracted (OCR): per sender inbox when From is one mailbox, then
 * per family address, over a day (lib/contact-center/inbound-mail.ts). The
 * narrower budget is charged first, so a sender over its own budget does not
 * spend the family's. Fail-closed like every durable limiter here: unreadable
 * means withheld, and the message is still filed with the deterministic
 * classification. Audit N1.
 */
async function conciergeBudgetAllows(admin: Admin, familyId: string, senderMailbox: string | null): Promise<boolean> {
  if (senderMailbox) {
    const sender = await enforceRequestRateLimit(admin, `cc-email:sender:${familyId}:${canonicalMailbox(senderMailbox)}`,
      { limit: EMAIL_CONCIERGE_PER_SENDER_PER_DAY, windowMs: DAY_MS });
    if (!sender.ok) return false;
  }
  const family = await enforceRequestRateLimit(admin, `cc-email:family:${familyId}`, { limit: EMAIL_CONCIERGE_PER_FAMILY_PER_DAY, windowMs: DAY_MS });
  return family.ok;
}

/** Whether one more auto-reply may reach this inbox from this family address today. Audit N2, N6. */
async function replyBudgetAllows(admin: Admin, familyId: string, to: string): Promise<boolean> {
  const sender = await enforceRequestRateLimit(admin, `cc-email-reply:${familyId}:${canonicalMailbox(to)}`,
    { limit: EMAIL_REPLY_PER_SENDER_PER_DAY, windowMs: DAY_MS });
  if (!sender.ok) return false;
  const family = await enforceRequestRateLimit(admin, `cc-email-reply:${familyId}`, { limit: EMAIL_REPLY_PER_FAMILY_PER_DAY, windowMs: DAY_MS });
  return family.ok;
}

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_BODY = 1024 * 1024; // inbound emails can carry a lot of text

// The password of HTTP Basic credentials (RFC 7617), for providers that cannot
// set a custom header but can carry `user:password@` in the webhook URL
// (Postmark documents this; confirm it for any other provider before moving
// MX, with the runbook's §3 check). The URL form is only how the provider is
// CONFIGURED: what it sends is an `Authorization: Basic` header, so the secret
// travels outside the request line that access logs record. Any username; the
// secret is the password. No colon, or an empty password, is no credential.
function basicAuthPassword(authorization: string | null): string | null {
  const match = /^Basic\s+([A-Za-z0-9+/=]+)\s*$/i.exec(authorization ?? '');
  if (!match) return null;
  const decoded = Buffer.from(match[1], 'base64').toString('utf8');
  const colon = decoded.indexOf(':');
  if (colon < 0) return null;
  const password = decoded.slice(colon + 1);
  return password === '' ? null : password;
}

function authorized(req: NextRequest): boolean {
  const secret = process.env.CONTACT_CENTER_INBOUND_SECRET;
  // No secret, no inbound mail — in every build. This route is a public
  // callback in middleware.ts, so this check is all that stands in front of
  // it, and NODE_ENV is not a security decision: a dev or self-hosted server
  // run without NODE_ENV=production used to accept anyone's mail here (SEC-002;
  // the Twilio ingress was fixed the same way, lib/server/twilio-ingress.ts).
  if (!secret) return false;
  const header = req.headers.get('x-inbound-secret');
  const basic = basicAuthPassword(req.headers.get('authorization'));
  const query = new URL(req.url).searchParams.get('key');
  // The query-string form still works, because the provider's webhook is
  // configured outside this repository and silently breaking inbound mail is
  // worse than the leak. It is not silent either way: a secret in a URL is
  // written to every access log, proxy log, and Referer along the path, so
  // taking that route says so, once per request, in the operator's own logs.
  // A provider that cannot set a header can use Basic credentials instead
  // (above), so no provider needs this form. Removing it is an operator
  // action — see docs/runbooks/family-contact-center-routing.md. Audit
  // C3-S5-08 (F-E06).
  if (!header && !basic && query) {
    console.warn('[contact-center] inbound secret arrived in the query string; move the provider to the x-inbound-secret header or to Basic credentials in the webhook URL');
  }
  // The first credential presented decides; a wrong one is not rescued by a
  // right one further down the list.
  const provided = header ?? basic ?? query;
  // Constant-time, by HMAC digest (lib/server/secret-equals). Audit C3-S5-08.
  return secretEquals(provided, secret);
}

// Pull the fields we need from either a parsed form or a JSON body.
function pick(src: Record<string, unknown>, ...keys: string[]): string {
  for (const k of keys) {
    const v = src[k];
    if (typeof v === 'string' && v.trim()) return v;
  }
  return '';
}

export async function POST(req: NextRequest) {
  if (!authorized(req)) return new NextResponse('Unauthorized', { status: 401 });

  const ctype = req.headers.get('content-type') ?? '';
  let fields: Record<string, unknown> = {};
  const attachments: File[] = [];
  try {
    if (ctype.includes('application/json')) {
      const raw = await readBoundedRequestText(req, MAX_BODY);
      if (!raw.ok) return new NextResponse('Payload too large', { status: 413 });
      const parsed: unknown = JSON.parse(raw.text);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return new NextResponse('Invalid payload', { status: 400 });
      fields = parsed as Record<string, unknown>;
    } else {
      const form = await readBoundedRequestFormData(req, MAX_MULTIPART_EMAIL_BYTES);
      if (!form.ok) return new NextResponse('Payload too large', { status: 413 });
      for (const [key, value] of form.value.entries()) {
        if (typeof value === 'string') fields[key] = value;
        else attachments.push(value);
      }
    }
  } catch {
    return new NextResponse('Invalid payload', { status: 400 });
  }

  // Every one of these is bounded to what the urgent receipt's schema accepts,
  // not just `body`.
  //
  // captureInboundWithUrgency parses its input against those exact caps and
  // does not catch the ZodError, so it reached this route's `catch` and
  // answered 503 — with nothing written. No inbox row, no escalation, no
  // notification, no auto-reply, and deterministic, so every provider
  // redelivery failed the same way. A school mailing a class distribution list
  // has a `To` header well past 512 characters, and the non-urgent path files
  // it fine, so the loss landed precisely on the messages this subsystem
  // exists to escalate.
  //
  // Bounding here rather than widening the schema: these are headers from an
  // unauthenticated sender, and the caps are the contract. Truncating an
  // absurd header keeps the message; refusing it loses the message.
  const to = pick(fields, 'to', 'To', 'recipient', 'envelope_to').slice(0, MAX_ADDRESS);
  const from = pick(fields, 'from', 'From', 'sender').slice(0, MAX_ADDRESS) || null;
  const subject = pick(fields, 'subject', 'Subject').slice(0, MAX_SUBJECT) || null;
  const body = (pick(fields, 'text', 'body-plain', 'stripped-text', 'plain') || pick(fields, 'html', 'body-html')).slice(0, MAX_RECEIPT_BODY);
  const messageId = pick(fields, 'Message-Id', 'message-id', 'messageId').slice(0, MAX_PROVIDER_REF) || null;

  // Nothing in the household is read until a bubaly recipient is known: a
  // family address (`smith@bubaly.com`) or a member bot's (`smith+dan@...`).
  const local = parseRecipientLocal(to);
  if (!local && !parseMemberRecipient(to)) return NextResponse.json({ ok: true, skipped: 'no bubaly recipient' });

  const admin = createServiceClient();
  // A member bot's own address goes to that member's private inbox and nowhere
  // else, so it is settled before the family's routing.
  const member = await routeMemberBotMessage(admin, {
    channel: 'email', to, from, subject, body: body || subject || '', providerRef: messageId,
  });
  if (member.kind === 'error') return new NextResponse('Routing temporarily unavailable', { status: 503 });
  if (member.kind === 'filed') return NextResponse.json({ ok: true, routed: 'member_bot' });
  if (member.kind === 'dropped') return NextResponse.json({ ok: true, skipped: 'unknown address' });
  if (!local) return NextResponse.json({ ok: true, skipped: 'no bubaly recipient' });

  const routed = await resolveFamilyByEmailLocalResult(admin, local);
  if (routed.error) {
    console.error('[contact-center] email routing read failed', routed.error);
    return new NextResponse('Routing temporarily unavailable', { status: 503 });
  }
  const familyId = routed.familyId;
  if (!familyId) return NextResponse.json({ ok: true, skipped: 'unknown address' });

  // Family+ only, from the same constant the Contact Center screen and
  // onboarding provisioning read. Provisioning is gated too, so in practice a
  // family below the line has no address for anything to arrive at; this covers
  // the one case that leaves — an address issued while the family was Family+
  // and still resolvable after they downgraded.
  //
  // resolveFamilyPlanLevel THROWS when the subscription read fails, and that
  // distinction is the whole point of catching it here: an unreadable plan is
  // not an unentitled family. Answering 200 would tell the provider the message
  // was handled and there would be no retry and no copy of it anywhere, so a
  // failed read answers 503 exactly as the other reads in this route do.
  let familyPlanLevel: number;
  try {
    familyPlanLevel = await resolveFamilyPlanLevel(admin, familyId);
  } catch (error) {
    console.error('[contact-center] email plan read failed', error);
    return new NextResponse('Contact Center temporarily unavailable', { status: 503 });
  }
  if (familyPlanLevel < FAMILY_EMAIL_MIN_PLAN_LEVEL) {
    console.warn('[contact-center] inbound email for a family below the email plan level', { familyId, familyPlanLevel });
    return NextResponse.json({ ok: true, skipped: 'plan' });
  }

  const [channelResult, familyResult] = await Promise.all([
    getOrCreateChannelResult(admin, familyId),
    settle(admin.from('families').select('name').eq('id', familyId).maybeSingle()),
  ]);
  if (channelResult.error || familyResult.error) {
    console.error('[contact-center] email family context read failed', channelResult.error ?? familyResult.error);
    return new NextResponse('Contact Center temporarily unavailable', { status: 503 });
  }
  const channel = channelResult.data;
  const familyLabel = familyResult.data?.name || 'the family';
  const text = body || subject || '';

  // The concierge (a model call) and the attachment extraction (OCR) are
  // budgeted per sender inbox and per family address BEFORE the model is asked.
  // Anyone can mail this address with a fresh Message-Id each time, and until
  // now every one of them was one model call and one extraction pass; the only
  // budget on the whole path was the urgent SMS lane's. Over budget the message
  // is still filed — with the deterministic classification the concierge
  // itself falls back to — and the extraction and the auto-reply are withheld
  // (lib/contact-center/inbound-mail.ts; audit N1).
  const senderMailbox = parseSingleMailbox(from);
  const withinConciergeBudget = await conciergeBudgetAllows(admin, familyId, senderMailbox);
  if (!withinConciergeBudget) {
    console.warn('[contact-center] inbound email over the concierge budget: filed with the deterministic classification; attachments and auto-reply withheld', { familyId });
  }
  const result = withinConciergeBudget
    ? await runConcierge({ channel: 'email', from: from ?? undefined, text, familyLabel })
    : withheldConcierge(text, familyLabel);
  let filed: Awaited<ReturnType<typeof captureInboundWithUrgency>>;
  try { filed = await captureInboundWithUrgency(admin, {
    familyId, channel: 'email', from: from ?? undefined, to, subject: subject ?? undefined,
    body: body || subject || '(no content)', providerRef: messageId ? familyScopedEmailRef(familyId, messageId) : undefined,
    aiSummary: result.summary, aiIntent: result.intent,
  }); } catch { return new NextResponse('Inbox temporarily unavailable', { status: 503 }); }
  const urgentOutcome = filed.urgentReceiptId ? await attemptUrgentDelivery(admin, filed.urgentReceiptId, familyId) : undefined;

  // A saved inbox delivery can still need paperwork enrichment. Retry the
  // same captured row before acknowledging it, including on redelivery.
  try {
    const paperworkText = [subject?.trim(), body.trim()].filter(Boolean).join('\n\n').slice(0, 4_000);
    if (paperworkText) await fileInboundPaperwork(admin, familyId, paperworkText, undefined, filed.providerRef, from);
  } catch (error) {
    console.error('[contact-center] email paperwork needs retry', error);
    return new NextResponse('Paperwork temporarily unavailable', { status: 503 });
  }

  // Capture may have succeeded before an earlier enrichment failure. Such a
  // retry still needs its first planner handoff; persisted requests retain the
  // existing provider-ref idempotency key so a completed handoff never repeats.
  let needsPlanning = filed.inserted;
  if (!filed.inserted && filed.messageId) {
    try {
      const saved = await settle(admin.from('family_inbox_messages').select('ai_handled')
        .eq('id', filed.messageId).eq('family_id', familyId).maybeSingle());
      if (saved.error || !saved.data || typeof saved.data.ai_handled !== 'boolean') throw saved.error ?? new Error('Handled state was unavailable');
      needsPlanning = !saved.data.ai_handled;
    } catch (error) {
      console.error('[contact-center] email handled state read failed', error);
      return new NextResponse('Inbox temporarily unavailable', { status: 503 });
    }
  }

  // M20: an appointment, a delivery or a personal note becomes work in the
  // planner (trust-gated, approval spine unchanged), and an emailed bill or
  // reservation becomes a paperwork row. Already handled messages skip the
  // planner while interrupted captures can finish their original handoff.
  if (needsPlanning) {
    try {
      const outcome = await routeInboundToPlanner(admin, {
        familyId, channel: 'email', messageId: filed.messageId,
        subject: subject ?? null, body: body || subject || '',
        intent: result.intent, providerRef: filed.providerRef, sender: from,
      });
      if (outcome.reason === 'no_scope' || outcome.reason === 'intake_failed') return new NextResponse('Planner temporarily unavailable', { status: 503 });
    } catch (error) {
      console.error('[contact-center] email planner routing threw', error);
      return new NextResponse('Planner temporarily unavailable', { status: 503 });
    }
  }

  // Every delivery retries attachments independently, including a duplicate
  // inbox message. Previously saved documents survive later failures and are
  // re-read by deterministic id, without repeating OCR or overwriting edits.
  // Over the concierge budget nothing is extracted: each file is reported
  // skipped, so the provider's record of this delivery says what happened.
  const attachmentResult: { ok: boolean; results: EmailAttachmentResult[] } = withinConciergeBudget
    ? await fileEmailAttachments(admin, {
      familyId, inboxMessageId: filed.messageId, providerRef: filed.providerRef,
      sender: from, subject, files: attachments,
    })
    : { ok: true, results: attachments.map((file) => ({ filename: safeContactText(file.name, 255) || 'attachment', status: 'skipped', reason: 'concierge_budget' })) };
  if (!attachmentResult.ok) {
    return NextResponse.json({ ok: false, retryable: true, attachments: attachmentResult.results }, {
      status: 503, headers: { 'Retry-After': '30' },
    });
  }

  if (urgentOutcome === 'failed') return new NextResponse('Urgent delivery state temporarily unavailable', { status: 503 });
  // Auto-reply acknowledges intake; it does not assert that the fallback text arrived.
  //
  // WHO it goes to is decided from the headers, never taken from them
  // (lib/contact-center/inbound-mail.ts; audit N2, N6). The message is filed
  // above either way — only the reply is withheld — for: mail that says it is
  // automatic or list traffic (a responder's answer re-entered here under a
  // fresh Message-Id, so the once-per-message reservation below never stopped
  // the loop), a sender the provider says failed SPF/DKIM/DMARC, a From that is
  // not exactly one mailbox, our own domain or sender, and bounce/no-reply/
  // kid-login mailboxes. A message over the concierge budget gets no reply.
  const autoReply = withinConciergeBudget && channel?.ai_concierge_enabled !== false && result.intent !== 'spam'
    ? decideAutoReplyRecipient(fields, from, FROM_EMAIL)
    : null;
  if (autoReply && !autoReply.ok) console.info('[contact-center] email auto-reply withheld', { familyId, reason: autoReply.reason });
  if (autoReply?.ok) {
    try {
      // Once per message, not once per delivery: everything above re-runs on a
      // redelivery, and this is the only step with an effect outside Bubaly.
      const reservation = { familyId, providerRef: filed.providerRef, messageId: filed.messageId };
      if (!await reserveEmailReply(admin, reservation)) return NextResponse.json({ ok: true, intent: result.intent, attachments: attachmentResult.results });
      // Budgeted per sender inbox and per family address, charged once per
      // message (after the reservation, so a redelivery is never charged
      // twice). Over budget — or with the limiter unreadable — the message is
      // filed and only the reply is withheld: the bound a responder that
      // ignores Auto-Submitted runs into.
      if (!await replyBudgetAllows(admin, familyId, autoReply.to)) {
        console.warn('[contact-center] email auto-reply withheld: over budget', { familyId });
        await finishEmailReply(admin, reservation, false);
        return NextResponse.json({ ok: true, intent: result.intent, attachments: attachmentResult.results });
      }
      const reply = filed.escalated ? (await getTranslations())('contactUrgent.replySaved') : result.reply;
      // Keep replies on the family's thread while respecting the configured
      // sender domain. The footer and message body are plain text in HTML.
      const familyAddress = buildBubalyAddress(local);
      const escapedFamilyLabel = familyLabel.replace(/&/g, '&amp;').replace(/</g, '&lt;');
      // The sender's subject is a stranger's text: stripped of control
      // characters and bounded before it becomes a Bubaly-signed subject line.
      const replySubject = subject ? safeSubjectText(subject, MAX_REPLY_SUBJECT) : '';
      const sent = await sendEmail({
        to: autoReply.to,
        from: familyReplySender(familyLabel, familyAddress),
        replyTo: familyAddress,
        subject: replySubject ? `Re: ${replySubject}` : `Message received — ${familyLabel}`,
        html: `<p>${reply.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</p><p style="color:#888;font-size:12px">— ${escapedFamilyLabel} via ${familyAddress}</p>`,
        // Marked automatic, so a compliant responder on the other side stays quiet.
        headers: AUTO_REPLY_HEADERS,
      });
      await finishEmailReply(admin, reservation, !!sent?.ok && !sent.skipped);
      if (sent.ok && !sent.skipped) {
        await recordOutboundMessage(admin, { familyId, channel: 'email', to: autoReply.to, body: reply });
      }
    } catch (error) { console.error('[contact-center] email auto-reply failed', error); }
  }

  return NextResponse.json({ ok: true, intent: result.intent, attachments: attachmentResult.results });
}
