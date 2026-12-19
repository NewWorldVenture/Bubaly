import 'server-only';
import { createHash } from 'node:crypto';
import type { createServiceClient } from '@/lib/supabase/server';
import type { Json, MemberRole, Tables } from '@/lib/database.types';
import {
  isTwilioConfigured, searchAvailableNumber, provisionNumber, findOwnedNumberSid, releaseNumber,
} from '@/lib/guardian/twilio';
import { submitRequest } from '@/lib/ai/runs/intake';
import { classifyPaperwork, paperworkKindFields, triagePaperwork, type PaperworkKind } from '@/lib/paperwork/triage';
import { dayKeyInTz, systemScopeForFamily } from '@/lib/services/scope';
import { enrichPaperworkEntities, PaperworkEnrichmentError } from '@/lib/services/paperwork';
import { classifyIntent, summarizeInbound, shouldNotifyFamily, shouldPlanInbound, type InboundChannel } from './routing';
import { escapeLike } from '@/lib/supabase/escape-like';
import { wroteNoRows } from '@/lib/supabase/errors';
import { appBaseUrl } from '@/lib/server/app-url';

type Admin = ReturnType<typeof createServiceClient>;
export type ContactChannel = Tables<'family_contact_channels'>;
type ContactCenterError = { message: string; code?: string };

/**
 * The URL registered with Twilio for this family's number. It MUST be byte-for-byte
 * what app/api/contact-center/{voice,sms}/route.ts verifies against, because Twilio
 * signs the URL it calls and those routes recompute that HMAC. Both sides now call
 * the same function; they used to differ only in the fallback, and that difference
 * alone made an unset NEXT_PUBLIC_APP_URL register a real URL and then reject every
 * call to it. See lib/server/app-url.ts.
 */
function appUrl(): string {
  return appBaseUrl();
}

/** Read a family's contact channel, creating the empty row on first access. */
export async function getOrCreateChannelResult(admin: Admin, familyId: string): Promise<{
  data: ContactChannel | null;
  error: ContactCenterError | null;
}> {
  const { data, error } = await admin.from('family_contact_channels').select('*').eq('family_id', familyId).maybeSingle();
  if (error) return { data: null, error };
  if (data) return { data: data as ContactChannel, error: null };
  const created = await admin
    .from('family_contact_channels')
    .upsert({ family_id: familyId }, { onConflict: 'family_id' })
    .select('*')
    .maybeSingle();
  return { data: (created.data ?? null) as ContactChannel | null, error: created.error };
}

export async function getOrCreateChannel(admin: Admin, familyId: string): Promise<ContactChannel | null> {
  const result = await getOrCreateChannelResult(admin, familyId);
  if (result.error) console.error('[contact-center] channel read/create failed', result.error);
  return result.data;
}

/** Resolve the family that owns a dedicated inbound number (webhook routing). */
export async function resolveFamilyByNumberResult(admin: Admin, toNumber: string): Promise<{
  familyId: string | null;
  error: ContactCenterError | null;
}> {
  const { data, error } = await admin
    .from('family_contact_channels')
    .select('family_id')
    .eq('phone_number', toNumber)
    .maybeSingle();
  return { familyId: data?.family_id ?? null, error };
}

export async function resolveFamilyByNumber(admin: Admin, toNumber: string): Promise<string | null> {
  const result = await resolveFamilyByNumberResult(admin, toNumber);
  if (result.error) console.error('[contact-center] phone routing read failed', result.error);
  return result.familyId;
}

/**
 * `_` is a legal character in a local-part AND the single-character wildcard in
 * LIKE/ILIKE. `local` here comes from the inbound message's `To` header, which
 * is attacker-controlled: without escaping, mail addressed to `smit_@bubaly.com`
 * resolves to the family that owns `smith`.
 *
 * Measured in Postgres 16 rather than reasoned about:
 *
 *   'smith'  ilike 'smit_'    -> t     <- another family's inbox
 *   'smith'  ilike 'smit\_'   -> f     <- escaped
 *   'smith'  ilike 's%'       -> t     <- one message reaches any family
 *   'smit_h' ilike 'smit\_h'  -> t     <- a real underscore still matches
 *
 * That last row is why this escapes rather than switching to `.eq`: addresses
 * containing an underscore are valid (see LOCAL_RE in ./address) and must keep
 * routing. `.eq` would also change the match from case-insensitive to
 * case-sensitive, and the unique index is on `lower(email_local)`.
 *
 * This is the defect class the child sign-in fix closed on the auth path; the
 * fix had not reached this call site, where the input is not merely guessable
 * but supplied by the sender.
 */
/** Resolve the family that owns a bubaly.com local-part (inbound email routing). */
export async function resolveFamilyByEmailLocalResult(admin: Admin, local: string): Promise<{
  familyId: string | null;
  error: ContactCenterError | null;
}> {
  const { data, error } = await admin
    .from('family_contact_channels')
    .select('family_id,email_local')
    // Keep legacy mixed-case addresses, but treat the local-part literally:
    // an allowed underscore must not select another family's address.
    .ilike('email_local', escapeLike(local))
    .limit(2)
    .maybeSingle();
  if (error) return { familyId: null, error };
  if (!data) return { familyId: null, error: null };
  if (typeof data.email_local !== 'string' || data.email_local.toLowerCase() !== local.toLowerCase()
    || typeof data.family_id !== 'string' || !data.family_id.trim()) {
    return { familyId: null, error: { message: 'Family email ownership could not be verified.' } };
  }
  return { familyId: data.family_id, error: null };
}

export async function resolveFamilyByEmailLocal(admin: Admin, local: string): Promise<string | null> {
  const result = await resolveFamilyByEmailLocalResult(admin, local);
  if (result.error) console.error('[contact-center] email routing read failed', result.error);
  return result.familyId;
}

/**
 * Hand back a number this call bought but did NOT get to keep.
 *
 * A stranded purchase is not a tidiness problem. The number stays live on our
 * account, stays pointed at our webhooks, and stays billing — while nothing in
 * the database names it, because `phone_number_sid` is the only record of it. A
 * caller then reaches a number that answers "This number is not in service" and
 * a text to it is dropped without ever reaching the family's inbox.
 *
 * `bought` is null when the purchase call itself threw: Twilio may still have
 * created the number before our 15s deadline, so the candidate is looked up by
 * value rather than assumed gone.
 */
async function releaseStrandedNumber(bought: { phoneNumber: string; sid: string } | null, candidate: string | null): Promise<void> {
  const phoneNumber = bought?.phoneNumber ?? candidate;
  try {
    const sid = bought?.sid ?? (candidate ? await findOwnedNumberSid(candidate) : null);
    if (!sid) return;
    if (await releaseNumber(sid)) return;
    // Unconfirmed: say which number, so it can be reconciled instead of billing
    // silently for a family that never received it.
    console.error('[contact-center] a provisioned number was not saved and could not be released', { sid, phoneNumber });
  } catch (e) {
    console.error('[contact-center] releasing an unsaved provisioned number failed', { sid: bought?.sid ?? null, phoneNumber }, e);
  }
}

/**
 * Buy + wire a dedicated Twilio number for a family. Key-gated: with no Twilio
 * config it flips the row to `pending` (a human/owner provisions it) and returns
 * a skipped result — the rest of the Contact Center works without it. Never
 * throws; returns a discriminated result.
 *
 * IDEMPOTENT, and that is load-bearing twice over. A family has ONE number and
 * it is the one they gave the school, the pediatrician and the plumber, so a
 * second call must return what they already own rather than buying a second
 * number and repointing the row at it — which silently took the published number
 * out of service. And a purchase is real money that starts recurring the instant
 * it succeeds, so a purchase this call cannot persist is given straight back.
 */
export async function provisionFamilyNumber(
  admin: Admin, familyId: string, areaCode?: string,
): Promise<{ ok: true; phoneNumber: string } | { ok: false; skipped: boolean; error?: string }> {
  const channel = await getOrCreateChannelResult(admin, familyId);
  if (channel.error) return { ok: false, skipped: false, error: 'Could not load the family contact channel.' };
  const existing = channel.data?.phone_number?.trim();
  if (existing) return { ok: true, phoneNumber: existing };
  if (!isTwilioConfigured()) {
    const { data: requested, error } = await admin.from('family_contact_channels').update({ provisioning_status: 'pending' }).eq('family_id', familyId).select('family_id');
    // Zero rows is the same unsaved request as an error. Audit C1-S9-69.
    if (error || wroteNoRows(requested)) return { ok: false, skipped: false, error: 'Could not save the phone request.' };
    return { ok: false, skipped: true };
  }
  let candidate: string | null = null;
  let bought: { phoneNumber: string; sid: string } | null = null;
  let kept = false;
  try {
    candidate = await searchAvailableNumber(areaCode);
    if (!candidate) return { ok: false, skipped: false, error: 'No numbers available for that area code.' };
    bought = await provisionNumber({
      phoneNumber: candidate,
      voiceUrl: `${appUrl()}/api/contact-center/voice`,
      smsUrl: `${appUrl()}/api/contact-center/sms`,
      friendlyName: `Bubaly Family ${familyId.slice(0, 8)}`,
    });
    // The number is BOUGHT by here, so a save that matched nothing must not
    // answer `ok: true` with it while the family's channel holds no number —
    // inbound calls to it could not be routed to them, and it went on billing
    // (Audit C1-S9-69). The write IS the claim: `phone_number is null` makes it
    // the one that can only be won once, so two parents clicking together (or
    // one parent with a stale tab) cannot end with two numbers bought and one of
    // them orphaned. `family_id` is this table's key — it has no `id` column,
    // so the claim reads back the number it wrote.
    const claim = await admin.from('family_contact_channels').update({
      phone_number: bought.phoneNumber,
      phone_number_sid: bought.sid,
      provisioning_status: 'active',
    }).eq('family_id', familyId).is('phone_number', null).select('phone_number');
    if (claim.error) {
      console.error('[contact-center] provisioned number could not be saved to the channel', { familyId, sid: bought.sid, error: claim.error });
      return { ok: false, skipped: false, error: 'The number could not be saved. Please try again.' };
    }
    const claimed = Array.isArray(claim.data) && claim.data.length === 1 && claim.data[0]?.phone_number === bought.phoneNumber;
    if (!claimed) {
      // Someone else got there first. Their number is the family's number; ours
      // goes back (in the `finally`, since `kept` stays false).
      const current = await getOrCreateChannelResult(admin, familyId);
      const winner = current.data?.phone_number?.trim();
      if (winner) return { ok: true, phoneNumber: winner };
      console.error('[contact-center] provisioned number could not be saved to the channel', { familyId, sid: bought.sid, error: current.error ?? 'no rows updated' });
      return { ok: false, skipped: false, error: 'The number could not be saved. Please try again.' };
    }
    kept = true;
    return { ok: true, phoneNumber: bought.phoneNumber };
  } catch (e) {
    // Logged on zero rows too; the failure itself is already being returned.
    // Audit C1-S9-69.
    const { data: failedRow, error: statusError } = await admin.from('family_contact_channels').update({ provisioning_status: 'failed' }).eq('family_id', familyId).select('family_id');
    if (statusError || wroteNoRows(failedRow)) console.error('[contact-center] failed to save provisioning failure status', statusError ?? 'no rows updated');
    console.error('[contact-center] number provisioning failed', e);
    return { ok: false, skipped: false, error: 'Could not provision a number. Please try again.' };
  } finally {
    if (!kept) await releaseStrandedNumber(bought, candidate);
  }
}

export type InboundRecord = {
  intent: string;
  escalated: boolean;
  messageId: string | null;
  /**
   * TRUE only when THIS call created the row. A provider that fires the same
   * webhook twice (0214 says in as many words that it will) arrives here a
   * second time with `inserted: false`, and the caller must not route it again:
   * the planner de-dupes on `client_request_id`, but a second paperwork row, a
   * second entry in the household queue and a double count in `countNeedsYou`
   * have nothing stopping them.
   */
  inserted: boolean;
  /** The ref this delivery is identified by — the provider's, or a derived one. */
  providerRef: string;
};

/**
 * Identify a delivery the provider gave no id for.
 *
 * `uq_inbox_provider_ref` is partial (`where provider_ref is not null`), so a
 * null ref de-dupes nothing: an email with no Message-Id, delivered twice, was
 * two rows, two runs and two copies of the same bill. The ref is therefore
 * derived from what the delivery IS — family, channel, sender, subject, body —
 * and namespaced `derived:` so it is never mistaken for something a provider
 * sent. The trade is that two byte-identical messages to one family on one
 * channel collapse into one row; that is the safer half of the trade, and it is
 * only reachable when the provider supplied no id at all.
 */
function derivedProviderRef(input: {
  familyId: string; channel: InboundChannel; from?: string; subject?: string; body: string;
}): string {
  const digest = createHash('sha256')
    .update([input.familyId, input.channel, input.from ?? '', input.subject ?? '', input.body].join('\u0000'))
    .digest('hex');
  return `derived:${digest.slice(0, 32)}`;
}

/** Share the exact intake identity with durable work recorded before capture. */
export function inboundProviderRef(input: { familyId: string; channel: InboundChannel; from?: string; subject?: string; body: string; providerRef?: string }): string {
  return (input.providerRef ?? '').trim() || derivedProviderRef(input);
}

/**
 * The ref an inbound EMAIL is stored under. `uq_inbox_channel_provider_ref` is
 * unique per channel across every family, and a Message-Id is written by the
 * sender and is the same for every recipient: one email to two families (a
 * school distribution list) arrived once per family with one Message-Id, the
 * second copy collided with the first family's row, and it was answered 503 on
 * every redelivery and never filed. A sender who knew a Message-Id could also
 * use it first and suppress the real message. Scoping the ref to the family
 * makes each family's copy its own row; the derived ref already includes it.
 */
export function familyScopedEmailRef(familyId: string, messageId: string): string {
  return `email:${createHash('sha256').update([familyId, messageId.trim()].join('\u0000')).digest('hex').slice(0, 48)}`;
}

/** The index is global: a duplicate must still belong to this inbound family. */
export async function findInboundMessage(admin: Admin, input: { familyId: string; channel: InboundChannel; providerRef: string }, signal?: AbortSignal): Promise<string | null> {
  const found = await admin.from('family_inbox_messages')
    .select('id,family_id,channel,provider_ref,direction', { count: 'exact' })
    .eq('channel', input.channel).eq('provider_ref', input.providerRef).limit(2).abortSignal(signal ?? AbortSignal.timeout(5000));
  if (found.error || !Array.isArray(found.data) || found.count !== found.data.length || found.data.length > 1) throw new Error('Inbound identity read failed');
  const row = found.data[0];
  if (!row) return null;
  if (!row.id || row.family_id !== input.familyId || row.channel !== input.channel || row.provider_ref !== input.providerRef || row.direction !== 'inbound') throw new Error('Inbound identity mismatch');
  return row.id;
}

/**
 * File an inbound message into the family's unified inbox. Runs the deterministic
 * concierge classification, de-dupes on the provider ref, and pings the family
 * (best-effort) when the intent is urgent. Returns the classified intent and —
 * load-bearing for the caller — whether this delivery was NEW.
 */
export async function recordInboundMessage(admin: Admin, input: {
  familyId: string; channel: InboundChannel; from?: string; to?: string;
  subject?: string; body: string; providerRef?: string; aiSummary?: string; aiIntent?: string;
}, signal?: AbortSignal): Promise<InboundRecord> {
  const intent = input.aiIntent ?? classifyIntent(input.body);
  const summary = input.aiSummary ?? summarizeInbound(input.body);
  const escalate = shouldNotifyFamily((intent as ReturnType<typeof classifyIntent>));
  const providerRef = inboundProviderRef(input);

  const seen = await findInboundMessage(admin, { ...input, providerRef }, signal);
  if (seen) return { intent, escalated: escalate, messageId: seen, inserted: false, providerRef };

  // PostgreSQL cannot infer the partial provider-ref index from a bare
  // PostgREST on_conflict target. Insert and resolve only a verified collision.
  const { data, error } = await admin.from('family_inbox_messages').insert({
    family_id: input.familyId,
    channel: input.channel,
    direction: 'inbound',
    from_addr: input.from ?? null,
    to_addr: input.to ?? null,
    subject: input.subject ?? null,
    body: input.body,
    ai_summary: summary,
    ai_intent: intent,
    provider_ref: providerRef,
  })
    .select('id').abortSignal(signal ?? AbortSignal.timeout(5000));
  if (error) {
    if (error.code === '23505') {
      const duplicate = await findInboundMessage(admin, { ...input, providerRef }, signal);
      if (duplicate) return { intent, escalated: escalate, messageId: duplicate, inserted: false, providerRef };
    }
    throw new Error('Inbound message persistence failed');
  }

  const messageId: string | null = data?.[0]?.id ?? null;
  if (messageId) return { intent, escalated: escalate, messageId, inserted: true, providerRef };

  throw new Error('Inbound message persistence returned no identity');
}

/** Paperwork triage kinds worth filing: a form, a bill, a receipt, a reservation. */
const FILEABLE_PAPERWORK: ReadonlySet<PaperworkKind> = new Set<PaperworkKind>([
  'permission_slip', 'school_notice', 'medical_form', 'sports',
  'bill_or_payment', 'event_flyer', 'receipt', 'reservation',
]);

export type InboundRouteOutcome = {
  /** True only when an `ai_requests` row exists for this message. */
  routed: boolean;
  requestId: string | null;
  runId: string | null;
  paperworkItemId: string | null;
  /**
   * `unverified_sender`: the message is kept in the inbox for a person to read
   * and hand to Bubaly ("Handle it"); nothing was planned from it.
   */
  reason: 'filed' | 'not_actionable' | 'no_text' | 'no_scope' | 'intake_failed' | 'unverified_sender';
};

/** A family member the code can prove sent an inbound message. */
export type InboundSender = { memberId: string; userId: string; role: MemberRole };

export type SenderCheck = { ok: true; sender: InboundSender | null } | { ok: false };

/**
 * Who an inbound message is FROM, when — and only when — the code can prove it.
 *
 * One case is provable: a text message whose `From` is a number an active
 * member of THIS family confirmed with a one-time code when they signed in by
 * phone (`auth.users.phone_confirmed_at`). Twilio signs the webhook, so `From`
 * is the number the carrier delivered, and the code proves the member holds
 * it. `family_members.phone` and `profiles.phone` are free text the member
 * typed and prove nothing, so they are never read here.
 *
 * Nothing else is provable, so nothing else is anyone:
 *   - email: `From` is a header the sender writes. The webhook secret proves
 *     the PROVIDER posted it, not who wrote it. Even the receiving side's
 *     DMARC pass (inbound-mail.ts `inboundSenderVerified`) proves only the
 *     From DOMAIN, not that the member is the one writing, so email never
 *     plans as a member;
 *   - a voicemail: caller ID is whatever the caller's network presents.
 *
 * Two members on one confirmed number prove neither of them. A read that fails
 * is `ok: false`, so the webhook answers 503 rather than deciding on a guess.
 */
export async function verifiedInboundSender(
  admin: Admin,
  input: { familyId: string; channel: InboundChannel; from?: string | null },
): Promise<SenderCheck> {
  if (input.channel !== 'sms') return { ok: true, sender: null };
  const from = (input.from ?? '').trim();
  if (!/^\+[1-9]\d{6,14}$/.test(from)) return { ok: true, sender: null };
  const digits = from.slice(1);

  const { data: members, error } = await admin.from('family_members')
    .select('id, user_id, role, is_active, family_id')
    .eq('family_id', input.familyId)
    .eq('is_active', true)
    .not('user_id', 'is', null);
  if (error || !Array.isArray(members)) {
    console.error('[contact-center] inbound sender roster read failed', { familyId: input.familyId, error });
    return { ok: false };
  }

  const matches: InboundSender[] = [];
  for (const member of members) {
    if (member.family_id !== input.familyId || member.is_active !== true || !member.user_id) continue;
    const { data, error: userError } = await admin.auth.admin.getUserById(member.user_id);
    // An account that cannot be read proves nothing about this message; the
    // safe reading is "not them", which leaves the text in the inbox.
    if (userError || !data?.user) continue;
    const confirmed = data.user.phone && data.user.phone_confirmed_at ? data.user.phone.replace(/\D/g, '') : null;
    if (confirmed && confirmed === digits) matches.push({ memberId: member.id, userId: member.user_id, role: member.role });
  }
  return { ok: true, sender: matches.length === 1 ? matches[0] : null };
}

/**
 * M20's missing half: after an inbound message is filed, hand the actionable
 * ones to the planner so they become work instead of a line in a log.
 *
 * WHO SENT IT DECIDES WHETHER ANYTHING IS PLANNED. A Contact Center number
 * and address are public, so the text is, by default, a stranger's words. It
 * used to be filed under a SYSTEM scope — which the trust gate evaluates as an
 * automation-trusted adult — so an outsider's email or SMS was planned and
 * executed with household authority: events on a child's calendar, family-wide
 * urgent notifications, announcements, with nobody asked. Now:
 *
 *   - a sender `verifiedInboundSender` can prove is an active member of this
 *     family files the text as THEIR OWN request, under their own member
 *     scope and role, exactly as if they had typed it into the Ask bar;
 *   - anyone else's message stays where `recordInboundMessage` put it: in the
 *     inbox, unhandled, for a person to read. A member who wants Bubaly to act
 *     on it presses "Handle it", which fences the text as untrusted content
 *     and holds every write the plan makes for a parent or adult.
 *
 * No message is ever planned under a system scope here.
 *
 * A REDELIVERY MUST NOT PLAN TWICE, and that is guarded in two places: the
 * webhook only calls this when `recordInboundMessage` reports it actually
 * inserted the row, and the provider ref becomes the request's
 * `client_request_id`, so an intake that is reached anyway re-finds the request
 * it already made rather than planning again.
 *
 * `ai_handled` is written only after the request is persisted; there is no
 * `request_id` column to stamp (see the migration ask), so the link between the
 * row and its run is not claimed anywhere it cannot be proved.
 *
 * Paperwork persistence/enrichment failures throw a retryable error. The email
 * adapter must revisit saved paperwork before its existing planner dedupe.
 */
export async function routeInboundToPlanner(admin: Admin, input: {
  familyId: string;
  channel: InboundChannel;
  messageId: string | null;
  subject?: string | null;
  body: string;
  intent: string;
  providerRef?: string | null;
  sender?: string | null;
  /**
   * Email only: whether the receiving side proved the sender
   * (lib/contact-center/inbound-mail.ts `inboundSenderVerified`). Recorded on
   * the paperwork it files so an unproven From is never matched to a saved
   * household contact. It does NOT make the sender anyone for planning.
   */
  senderVerified?: boolean;
  /** Injectable for tests; production uses the real intake. */
  submit?: typeof submitRequest;
  /** Injectable for tests; production proves the sender with `verifiedInboundSender`. */
  resolveSender?: typeof verifiedInboundSender;
  now?: Date;
}): Promise<InboundRouteOutcome> {
  const empty: InboundRouteOutcome = { routed: false, requestId: null, runId: null, paperworkItemId: null, reason: 'not_actionable' };

  const text = [(input.subject ?? '').trim(), (input.body ?? '').trim()].filter(Boolean).join('\n\n').slice(0, 4_000);
  if (!text) return { ...empty, reason: 'no_text' };

  // Paperwork first, and BEFORE the planner gate — which is what makes the
  // sentence below true rather than aspirational. An emailed bill or
  // reservation is a record the family needs whether or not the planner does
  // anything with the message, and the intents the planner declines are
  // precisely where that matters most: "Final notice: invoice #4471, $240.00
  // due March 9" matches the spam rule in routing.ts on the words "final
  // notice", so it was classified `spam`, returned here before this line, and
  // filed NOTHING — while triagePaperwork reads that same text as
  // bill_or_payment with its amount and due date. The bill the household most
  // needed on file was the one the router was most confident to drop.
  //
  // Filed idempotently: the webhook's caller already skips a redelivery, and
  // the filer itself refuses to make the same record twice.
  const paperworkItemId = input.channel === 'email'
    ? await fileInboundPaperwork(admin, input.familyId, text, input.now, input.providerRef, input.sender, input.senderVerified)
    : null;

  // The planner gate applies only to PLANNING. A message that is not worth a
  // run can still be worth a record, and the outcome now reports the row it
  // filed rather than a bare `not_actionable`.
  if (!shouldPlanInbound(input.intent)) return { ...empty, paperworkItemId };

  // Only a member the code can prove sent this may have it planned, and then
  // with their own authority. Everyone else's message is an inbox item.
  const checked = await (input.resolveSender ?? verifiedInboundSender)(admin, {
    familyId: input.familyId, channel: input.channel, from: input.sender ?? null,
  });
  if (!checked.ok) return { ...empty, paperworkItemId, reason: 'no_scope' };
  if (!checked.sender) return { ...empty, paperworkItemId, reason: 'unverified_sender' };

  const scope = await systemScopeForFamily(admin, input.familyId, {
    userId: checked.sender.userId,
    memberId: checked.sender.memberId,
    role: checked.sender.role,
    actorKind: 'member',
  });
  if (!scope) return { ...empty, paperworkItemId, reason: 'no_scope' };

  const submit = input.submit ?? submitRequest;
  const clientRequestId = input.providerRef ? `inbound:${input.channel}:${input.providerRef}` : null;
  const filed = await submit(scope, { text, clientRequestId }, { now: input.now });
  if (!filed.ok) {
    console.error('[contact-center] inbound routing to the planner failed', filed.error);
    return { ...empty, paperworkItemId, reason: 'intake_failed' };
  }

  if (input.messageId) {
    const { data: stamped, error } = await admin
      .from('family_inbox_messages')
      .update({ ai_handled: true })
      .eq('id', input.messageId)
      .eq('family_id', input.familyId)
      .select('id');
    // The request exists either way; a failed stamp is a display gap, not a
    // lost message, so it is logged rather than thrown — on zero rows as well
    // as on an error. Audit C1-S9-69.
    if (error || wroteNoRows(stamped)) console.error('[contact-center] handled stamp failed', error ?? { messageId: input.messageId, error: 'no rows updated' });
  }

  return {
    routed: true,
    requestId: filed.data.requestId,
    runId: filed.data.runId,
    paperworkItemId,
    reason: 'filed',
  };
}

/**
 * Run the deterministic paperwork triage over an inbound email and file it when
 * it recognises something. Only columns 0169 actually defines are written, and
 * a kind the CHECK does not admit ('receipt', 'reservation') is stored as its
 * closest admitted value with the finer kind kept in `meta`.
 *
 * IDEMPOTENT, because a webhook fires twice and a family must not be shown two
 * copies of one water bill. A saved delivery's provider_ref is checked first,
 * so an edited source body remains the same item on retry. The legacy fallback
 * is raw_text under family_id. Enrichment only updates metadata and compares
 * the saved row version before writing, preserving later user edits.
 */
export async function fileInboundPaperwork(
  admin: Admin, familyId: string, text: string, now?: Date, providerRef?: string | null, sender?: string | null,
  senderVerified = false,
): Promise<string | null> {
  // Whether this is paperwork at all does not depend on the day; what it is
  // due, and how urgent, does — and that is the FAMILY's day, read off their
  // own zone (lib/paperwork/triage.ts, TriageToday). The same household scope
  // runs the enrichment below.
  if (!FILEABLE_PAPERWORK.has(classifyPaperwork(text))) return null;
  const scope = await systemScopeForFamily(admin, familyId, { now });
  if (!scope) throw new PaperworkEnrichmentError('Could not read the paperwork household. Retry.');
  const triage = triagePaperwork(text, dayKeyInTz(now ?? new Date(), scope.tz));
  const rawText = text.slice(0, 20_000);

  // The delivery identity survives a person's edit to raw_text. Fall back to
  // the legacy text key only when no item for this delivery has been filed.
  const byDelivery = providerRef ? await admin.from('paperwork_items').select('id')
    .eq('family_id', familyId).contains('meta', { source: 'inbound_email', provider_ref: providerRef }).limit(1).maybeSingle() : null;
  if (byDelivery?.error) {
    console.error('[contact-center] inbound paperwork delivery read failed', byDelivery.error);
    throw new PaperworkEnrichmentError('Could not check the saved paperwork delivery. Retry.');
  }
  const existing = byDelivery?.data?.id ? byDelivery : await admin
    .from('paperwork_items')
    .select('id')
    .eq('family_id', familyId)
    .eq('raw_text', rawText)
    .limit(1)
    .maybeSingle();
  if (existing.error) {
    console.error('[contact-center] inbound paperwork de-dupe read failed', existing.error);
    throw new PaperworkEnrichmentError('Could not check the saved paperwork. Retry.');
  }
  const enrich = async (id: string) => {
    const result = await enrichPaperworkEntities(scope, id);
    if (!result.ok) throw new PaperworkEnrichmentError(result.error);
    return id;
  };
  if (existing.data?.id) return enrich(existing.data.id);

  const fields = paperworkKindFields(triage.kind);
  const { data, error } = await admin
    .from('paperwork_items')
    .insert({
      family_id: familyId,
      kind: fields.kind,
      title: triage.title,
      summary: triage.summary,
      raw_text: rawText,
      sender: sender ?? null,
      due_on: triage.due_on,
      amount: triage.amount,
      urgency: triage.urgency,
      // `actions` is a jsonb column; the triage result is a plain array of flat
      // records, which is valid JSON but not structurally `Json` to TypeScript.
      actions: triage.actions as unknown as Json,
      // `sender` is the From header as written. Only when the receiving side
      // proved it does enrichment match it to a saved household contact
      // (lib/services/paperwork/index.ts).
      meta: { ...fields.meta, source: 'inbound_email', provider_ref: providerRef ?? null, sender_verified: senderVerified === true },
    })
    .select('id')
    .maybeSingle();
  if (error) {
    console.error('[contact-center] inbound paperwork insert failed', error);
    throw new PaperworkEnrichmentError('Could not save the paperwork. Retry.');
  }
  if (!data?.id) throw new PaperworkEnrichmentError('Could not confirm the saved paperwork. Retry.');
  return enrich(data.id);
}

/** Record an outbound message the concierge sent (auto-reply), for the timeline. */
export async function recordOutboundMessage(admin: Admin, input: {
  familyId: string; channel: InboundChannel; to?: string; body: string;
}): Promise<void> {
  const { error } = await admin.from('family_inbox_messages').insert({
    family_id: input.familyId,
    channel: input.channel,
    direction: 'outbound',
    to_addr: input.to ?? null,
    body: input.body,
    ai_handled: true,
    status: 'read',
  });
  if (error) {
    console.error('[contact-center] outbound message persistence failed', error);
    throw new Error('Outbound message persistence failed');
  }
}
