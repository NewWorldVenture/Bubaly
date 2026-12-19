import { NextRequest, NextResponse } from 'next/server';
import { refuseClosedOrTrialEnded } from '@/lib/server/account-standing';
import { assertAIRequestFamily, getAIRequestTranslations } from '@/lib/server/ai-request-context';
import { authenticateAI } from '@/lib/server/ai-access';
import { prepareSpeechText } from '@/lib/ai/voice';
import { enforceAIRateLimit } from '@/lib/server/ai-rate-limit';
import { MAX_SMALL_JSON_BYTES, readBoundedRequestJson } from '@/lib/server/bounded-request-body';

export const runtime = 'nodejs';
export const maxDuration = 60;

// Text-to-speech for "AI speaks back". Takes assistant text + an optional voice,
// returns an MP3 stream from OpenAI's speech endpoint. The key stays server-side.
// Honest 503 when OpenAI isn't configured — never synthesizes a fake/silent clip.
//
// Auth is `authenticateAI` — the same cookie-or-bearer resolver /api/ai uses —
// so the phone can be spoken to as well as the browser, and an anonymous caller
// gets a JSON 401.
export async function POST(req: NextRequest) {
  const t = await getAIRequestTranslations(req);
  try {
    const authed = await authenticateAI(req);
    if (authed instanceof NextResponse) return authed;
    const { supabase, ctx } = authed;
    const familyError = assertAIRequestFamily(req, ctx.active.familyId, t);
    if (familyError) return familyError;
    // A closed or trial-ended family is refused before any work: see lib/server/account-standing.ts.
    const refused = await refuseClosedOrTrialEnded(supabase, ctx.active.familyId);
    if (refused) return refused;
    const limited = await enforceAIRateLimit(supabase, `ai-voice-speak:${ctx.user.id}`, { limit: 30 });
    if (!limited.ok) return NextResponse.json(
      { error: t('speak.tooManyVoiceRequestsPlease') },
      { status: 429, headers: { 'Retry-After': String(limited.retryAfter) } },
    );
    const boundedBody = await readBoundedRequestJson(req, MAX_SMALL_JSON_BYTES);
    if (!boundedBody.ok) return NextResponse.json({ error: boundedBody.reason === 'too_large' ? 'Request body is too large.' : 'Invalid request body' }, { status: 400 });
    const { text, voice, exchangeId } = (boundedBody.value ?? {}) as { text?: string; voice?: string; exchangeId?: unknown };
    const speech = prepareSpeechText(text ?? '');
    if (!speech) return NextResponse.json({ error: t('speak.nothingToSay') }, { status: 400 });

    // Spoken answers came from OpenAI's speech model. bubaly.com uses only
    // Bubaly_Bot now (no OpenAI since 2026-12-18), which has no voice, so this
    // answers "not configured" and the app speaks with the browser's own voice
    // (lib/hooks/use-voice.ts falls back on a 503).
    void voice; void exchangeId;
    return NextResponse.json(
      { error: t('speak.voiceIsnTConfiguredAdd'), code: 'not_configured' },
      { status: 503 },
    );
  } catch (err) {
    console.error('TTS route error', err);
    return NextResponse.json({ error: t('speak.somethingWentWrongPleaseTry') }, { status: 500 });
  }
}
