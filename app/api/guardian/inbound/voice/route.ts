// app/api/guardian/inbound/voice/route.ts
// Twilio webhook — called when an inbound call arrives on a Bubaly Guardian number.
// Runs the decision pipeline and responds with TwiML within the 5-second window.

import { NextRequest, NextResponse } from 'next/server';
import { getTranslations } from '@/lib/i18n/server';
import { createServiceClient } from '@/lib/supabase/server';
import { runDecisionPipeline } from '@/lib/guardian/pipeline';
import { buildInitialGreeting, buildVoicemailPrompt } from '@/lib/guardian/ai-screen';
import { withRecordingNotice } from '@/lib/guardian/recording-notice';
import {
  wrapTwiml, twimlSay, twimlGather, twimlRecord, twimlDial, twimlHangup,
  lookupCallerName,
} from '@/lib/guardian/twilio';
import { twilioRefusal, verifyTwilioRequest } from '@/lib/server/twilio-ingress';
import { formatPhone } from '@/lib/guardian/phone';
import { callCameFromMemberPhone } from '@/lib/guardian/handoff';
import { detectScamFromText } from '@/lib/guardian/scam';
import { claimGuardianCallback, isValidGuardianEventId, markGuardianCallbackProcessed, releaseGuardianCallback } from '@/lib/guardian/callbacks';
import { readBoundedRequestFormData } from '@/lib/server/bounded-request-body';
import { wroteNoRows } from '@/lib/supabase/errors';
import type { Database } from '@/lib/database.types';
import { appBaseUrl } from '@/lib/server/app-url';

export const runtime = 'nodejs';

// Where Twilio should call BACK: the `action`/`transcribeCallback` URLs embedded
// in the TwiML below. Verifying an INBOUND request no longer reads this — see
// lib/server/twilio-ingress.ts, which takes the signed URL from the request.
const BASE_URL = appBaseUrl();
const MAX_TWILIO_BODY_BYTES = 64 * 1024;

export async function POST(req: NextRequest) {
  const tr = await getTranslations();
  // Parse Twilio form data
  const boundedForm = await readBoundedRequestFormData(req, MAX_TWILIO_BODY_BYTES);
  if (!boundedForm.ok) return new NextResponse(boundedForm.reason === 'too_large' ? 'Payload too large' : 'Invalid callback', { status: boundedForm.reason === 'too_large' ? 413 : 400 });
  const params = Object.fromEntries(boundedForm.value.entries()) as Record<string, string>;

  const verdict = verifyTwilioRequest(req, params, 'guardian/inbound/voice');
  if (!verdict.ok) return twilioRefusal(verdict);

  const callSid = params.CallSid ?? '';
  const from = params.From ?? null;
  const to = params.To ?? null;
  // Set by Twilio on a forwarded call when the carrier passes it on.
  const forwardedFrom = params.ForwardedFrom ?? null;
  const callStatus = params.CallStatus ?? '';

  if (!callSid || callStatus === 'completed') {
    return twimlResponse(wrapTwiml(twimlHangup()));
  }
  // `To` is the Guardian number the message reached, and it is the ONLY thing
  // that resolves which family this belongs to. Without it the profile lookup
  // matches nothing and the callback is consumed anyway — so refuse it here,
  // before the claim, rather than after.
  if (!isValidGuardianEventId(callSid) || !to) {
    return new NextResponse('Invalid callback', { status: 400 });
  }

  const supabase = createServiceClient();
  const claim = await claimGuardianCallback(supabase, 'inbound_voice', callSid);
  // Hanging up is right for a duplicate and wrong for an outage: it ends a real
  // call and tells Twilio the callback succeeded. A 503 lets Twilio apply its
  // own fallback for the call instead of this route silently dropping it.
  if (claim === 'unavailable') return new NextResponse('', { status: 503 });
  if (claim !== 'claimed') return twimlResponse(wrapTwiml(twimlHangup()));
  const finish = async (xml: string) => {
    await markGuardianCallbackProcessed(supabase, callSid);
    return twimlResponse(xml);
  };

  // Find which family/member this number belongs to
  const { data: memberProfile, error: profileError } = await supabase.from('guardian_member_profiles')
    .select('id, family_id, member_id, ai_persona_name, ai_greeting_template, current_context, default_mode_immediate, default_mode_close, default_mode_trusted, default_mode_known, default_mode_unknown, default_mode_suspected_spam, default_mode_blocked, context_overrides, voicemail_greeting, guardian_phone')
    .eq('guardian_phone', to)
    .eq('is_active', true)
    .maybeSingle();

  // A FAILED lookup is not an unknown number. `maybeSingle()` answers
  // `data: null` plus PGRST116 when MORE THAN ONE profile holds this number —
  // which is exactly the state 0432's unique index exists to prevent, and which
  // a production database may already be in, because 0432 reports duplicates
  // rather than choosing which household loses its number. Dropping the error
  // turned that into "we do not know this number", and sent the caller to voicemail. Answering 5xx
  // instead leaves the event unconsumed so Twilio retries it, and puts the
  // reason somewhere a person can find.
  if (profileError) {
    console.error('[guardian-voice] Guardian number lookup failed', { to, error: profileError });
    // NOT `finish()`: that calls markGuardianCallbackProcessed, which is
    // precisely what must not happen here. The event has to stay unconsumed so
    // Twilio retries it once the duplicate is resolved — and "unconsumed"
    // includes the claim: held, it made that retry a 'settled' duplicate for
    // ten minutes, hung up on, and lost.
    await releaseGuardianCallback(supabase, 'inbound_voice', callSid);
    return new NextResponse(
      wrapTwiml(twimlSay('Sorry, we cannot take this call right now. Please try again shortly.')),
      { status: 503, headers: { 'content-type': 'application/xml; charset=utf-8' } },
    );
  }

  if (!memberProfile) {
    // Unknown number — just record to voicemail
    return finish(wrapTwiml(
      twimlRecord({
        action: `${BASE_URL}/api/guardian/status/voicemail`,
        text: withRecordingNotice('Hello! Please leave a message and we’ll get back to you.'),
        maxLength: 120,
      }),
    ));
  }

  const familyId = memberProfile.family_id as string;
  const memberId = memberProfile.member_id as string;

  // The profile names a member, but nothing in the database ties that member to
  // the profile's family (a plain FK to family_members.id), and every member
  // read below runs with the service role. So check the member really is this
  // family's before saying their name or putting a caller through to their
  // phone — the SMS lane refuses the same case in ownsDestination.
  const { data: owner, error: ownerError } = await supabase.from('family_members')
    .select('id, family_id, display_name').eq('id', memberId).eq('family_id', familyId).eq('is_active', true).maybeSingle();
  if (ownerError) {
    console.error('[guardian-voice] Guardian member lookup failed', { familyId, memberId, error: ownerError });
    await releaseGuardianCallback(supabase, 'inbound_voice', callSid);
    return new NextResponse('Guardian routing unavailable', { status: 503 });
  }
  if (!owner || (owner as { family_id?: string }).family_id !== familyId) {
    console.error('[guardian-voice] Guardian number names a member outside its family; refusing the call', { familyId, memberId, to });
    return finish(wrapTwiml(twimlSay(tr('voice.iMSorryWeRe')), twimlHangup()));
  }

  // Enrich caller ID via Twilio Lookup (best-effort, non-blocking)
  const callerName = await lookupCallerName(from ?? '').catch(() => null);

  // Run the decision pipeline
  let decision: Awaited<ReturnType<typeof runDecisionPipeline>>;
  try {
    decision = await runDecisionPipeline(supabase, {
      callerPhone: from,
      callerName,
      familyId,
      memberId,
      callSid,
    });
  } catch {
    // Nothing has been written yet (the pipeline only reads), so the retry may
    // take the call from the start.
    await releaseGuardianCallback(supabase, 'inbound_voice', callSid);
    return new NextResponse('Guardian routing unavailable', { status: 503 });
  }

  // Create communication record.
  //
  // The error was dropped, and the consequence is not "the call fails" — it is
  // that the call proceeds normally with NO record of it. `commId` goes
  // undefined, `updateCommStatus` returns early on it without a word, and the
  // family's guardian history simply has no entry: no caller, no trust level,
  // no scam verdict. The log silently under-reports exactly when something is
  // already wrong, and this is a safety log.
  //
  // It still must not drop the call — hanging up on a real caller is worse than
  // an incomplete log, and the routing decision above has already been made. So
  // it degrades LOUDLY instead: logged with the call SID, then continued.
  // Audit C1-S9-39.
  const { data: comm, error: commError } = await supabase.from('guardian_communications').insert({
    family_id: familyId,
    member_id: memberId,
    contact_id: decision.contactId,
    comm_type: 'call_inbound',
    direction: 'inbound',
    from_number: from,
    to_number: to,
    from_name: decision.contactName ?? callerName,
    trust_level_at_time: decision.trustLevel,
    routing_mode_used: decision.routingMode,
    routing_rule_id: decision.ruleId,
    ai_decision_reason: decision.reason,
    scam_detected: decision.scamDetected,
    scam_type: decision.scamType,
    scam_confidence: decision.spamScore,
    twilio_call_sid: callSid,
    status: 'received',
  }).select('id').maybeSingle();

  if (commError) {
    console.error('[guardian/inbound/voice] could not record the communication; call continues unlogged', {
      familyId, callSid, error: commError.message,
    });
  }
  const commId = comm?.id as string | undefined;

  // Route based on pipeline decision
  const { routingMode, memberProfile: profile } = decision;

  // The member's name for the greeting and the voicemail prompt, from the
  // family-checked row above. The profile's member_id was writable with a
  // member of ANOTHER family (its policy checks only the row's family_id), and
  // a service-role read by id alone then greeted with, and dialled, a stranger.
  // Such a profile is refused before the pipeline runs (see `owner`), and the
  // phone read below is scoped to the number's family as well, so neither read
  // can name or dial anyone outside it.
  const memberName = (owner as { display_name?: string | null }).display_name ?? 'the family';

  const { data: familyData } = await supabase.from('families').select('name').eq('id', familyId).maybeSingle();
  const familyName = (familyData as { name?: string } | null)?.name ?? 'the family';

  if (routingMode === 'blocked') {
    await updateCommStatus(supabase, commId, 'blocked');
    return finish(wrapTwiml(
      twimlSay(tr('voice.iMSorryWeRe')),
      twimlHangup(),
    ));
  }

  if (routingMode === 'immediate_ring' || routingMode === 'immediate_ai_summary') {
    // Ring through to the family member's actual number
    // This read does not degrade into a smaller answer — it changes the
    // routing. `immediate_ring` means the pipeline decided this caller should
    // be PUT THROUGH. A refused read left `memberPhone` undefined and fell
    // through to AI screening, so a caller the family had explicitly trusted
    // got interrogated by a bot instead of connected. The fall-through exists
    // for a member with no number on file, which is a different situation, and
    // it is preserved. Logged rather than failed, because a screened call still
    // reaches the family and a 503 would drop it. Audit C1-S9-43.
    const { data: member, error: memberError } = await supabase.from('family_members').select('phone').eq('id', memberId).eq('family_id', familyId).maybeSingle();
    if (memberError) {
      console.error('[guardian/inbound/voice] member phone read failed; trusted caller will be screened instead of connected', {
        familyId, memberId, callSid, error: memberError.message,
      });
    }
    const memberPhone = (member as { phone?: string } | null)?.phone;

    await updateCommStatus(supabase, commId, 'handled');

    // The member's own phone sent this call here (it forwards to the bot, or
    // it forwarded the bot's own ring back unanswered). Dialling it again
    // would loop the caller between the two, so take a message instead.
    if (memberPhone && callCameFromMemberPhone({ from, to, forwardedFrom, memberPhone })) {
      return finish(wrapTwiml(
        twimlRecord({
          action: `${BASE_URL}/api/guardian/status/voicemail?commId=${commId ?? ''}`,
          text: buildVoicemailPrompt(profile, memberName),
          maxLength: 120,
        }),
      ));
    }

    if (memberPhone) {
      const callerDisplay = decision.contactName ?? formatPhone(from);
      return finish(wrapTwiml(
        twimlSay(`Connecting you now. One moment please.`),
        twimlDial(memberPhone, to ?? undefined),
      ));
    }
    // No phone in this family (none configured, or the profile names someone
    // outside it): nothing is dialled. An immediate-ring call then matches none
    // of the modes below and ends at the default thank-you and hang-up.
  }

  if (routingMode === 'voicemail_first') {
    const prompt = buildVoicemailPrompt(profile, memberName);
    await updateCommStatus(supabase, commId, 'handled');
    return finish(wrapTwiml(
      twimlRecord({
        action: `${BASE_URL}/api/guardian/status/voicemail?commId=${commId ?? ''}`,
        text: prompt,
        maxLength: 120,
      }),
    ));
  }

  if (routingMode === 'silent_handling' || routingMode === 'ai_handle_first') {
    // Create screening session.
    //
    // Unlike the record above, this one cannot degrade quietly. The session id
    // goes straight into the TwiML gather action, so a failed insert produced
    // `?sessionId=&turn=1` — the AI greets the caller, the caller answers, and
    // their reply is posted to an endpoint that rejects an empty id with a 400.
    // The caller is left talking to nothing, mid-screening.
    //
    // 503 instead, which is the convention this feature already states in
    // `app/api/guardian/screen/route.ts`: *"A 503 lets Twilio fall back."*
    // Falling back is a real outcome; a dead gather action is not.
    const { data: session, error: sessionError } = await supabase.from('guardian_screening_sessions').insert({
      family_id: familyId,
      communication_id: commId,
      twilio_call_sid: callSid,
      caller_number: from,
      status: 'active',
      messages: [],
    }).select('id').maybeSingle();

    if (sessionError || !session?.id) {
      console.error('[guardian/inbound/voice] could not open a screening session; letting Twilio fall back', {
        familyId, callSid, error: sessionError?.message ?? 'no row returned',
      });
      return new NextResponse('', { status: 503 });
    }

    const sessionId = session?.id as string | undefined;
    const greeting = buildInitialGreeting(profile, memberName, familyName);

    await updateCommStatus(supabase, commId, 'screening');

    return finish(wrapTwiml(
      twimlGather({
        action: `${BASE_URL}/api/guardian/screen?sessionId=${sessionId ?? ''}&turn=1`,
        text: greeting,
        timeout: 8,
        speechTimeout: 'auto',
      }),
      // If caller doesn't speak, prompt again
      twimlSay(tr('voice.iDidnTCatchThat')),
      twimlHangup(),
    ));
  }

  // Default fallback
  return finish(wrapTwiml(
    twimlSay(tr('voice.thankYouForCallingWe')),
    twimlHangup(),
  ));
}

type CommStatus = Database['public']['Tables']['guardian_communications']['Row']['status'];

// `status` is CHECK-constrained in the database; take the column's own union so
// a typo is a compile error rather than a discarded update.
async function updateCommStatus(supabase: ReturnType<typeof createServiceClient>, commId: string | undefined, status: CommStatus) {
  if (!commId) return;
  // Discarded entirely before. A call shown as `received` forever, when it was
  // actually blocked or handled, is a guardian history that disagrees with what
  // happened — and the status is what the family reads to decide whether the
  // screening is working. Nothing here can be surfaced to the caller mid-call,
  // so it is logged rather than raised. Audit C1-S9-39.
  const { data: updated, error } = await supabase.from('guardian_communications')
    .update({ status }).eq('id', commId).select('id');
  if (error || wroteNoRows(updated)) {
    console.error('[guardian/inbound/voice] could not update the communication status', {
      commId, status, error: error?.message ?? 'no rows affected',
    });
  }
}

function twimlResponse(xml: string): NextResponse {
  return new NextResponse(xml, {
    status: 200,
    headers: { 'content-type': 'application/xml; charset=utf-8' },
  });
}
