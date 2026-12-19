// GET /api/helper-pass/<token> — a helper's card and the questions they sent
// the parents.
//
// PUBLIC: a babysitter, grandparent, tutor or house sitter has no Bubaly login.
// The unguessable link token IS the authorization (only its SHA-256 hash is
// stored), exactly as the gift link and the calendar feed token are. Every
// answer is no-store and no-referrer, and the token's shape is checked before
// anything — even the rate limiter — touches the database.
//
// Answers the card, the questions the helper sent the parents (with any
// answer) and the helper's own shift-log lines.
//
// `?only=questions` answers the question list alone: the helper's screen polls
// it every 20 seconds for the parents' replies, and rebuilding the whole card
// for that would read every section again.
import { NextRequest } from 'next/server';
import { createServiceClient } from '@/lib/supabase/server';
import { clientIp } from '@/lib/server/rate-limit';
import { enforceRequestRateLimit } from '@/lib/server/request-rate-limit';
import { looksLikePassToken } from '@/lib/helpers/pass';
import { loadHelperCard } from '@/lib/helpers/load-card';
import {
  HELPER_IP_LIMITS, gateHelperPass, helperIpKey, helperJson, markOpened, readHelperNotes, tooManyResponse,
  type HelperQuestionView,
} from '@/lib/helpers/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!looksLikePassToken(token)) return helperJson({ error: 'not_found' }, 404);

  const db = createServiceClient();
  const limited = await enforceRequestRateLimit(db, helperIpKey('open', clientIp(req.headers)), { limit: HELPER_IP_LIMITS.open });
  if (!limited.ok) return tooManyResponse(limited.retryAfter);

  const now = new Date();
  const gate = await gateHelperPass(db, token, 'open', now);
  if ('response' in gate) return gate.response;
  const { pass } = gate;

  const { data: rows, error: questionsError } = await db
    .from('helper_pass_questions')
    .select('id, question, answer, answered_at, created_at')
    .eq('pass_id', pass.id)
    .eq('family_id', pass.family_id)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(50);
  if (questionsError) {
    console.error('[helper-pass] questions read failed', { code: (questionsError as { code?: string }).code });
    return helperJson({ error: 'unavailable' }, 503);
  }
  const questions: HelperQuestionView[] = (rows ?? []).map((q) => ({
    id: q.id, question: q.question, answer: q.answer, answeredAt: q.answered_at, createdAt: q.created_at,
  }));

  if (req.nextUrl.searchParams.get('only') === 'questions') return helperJson({ questions });

  const notes = await readHelperNotes(db, pass);
  if (!notes) return helperJson({ error: 'unavailable' }, 503);
  let card;
  try {
    card = await loadHelperCard(db, pass, now);
  } catch (e) {
    console.error('[helper-pass] card read failed', { error: e instanceof Error ? e.message : 'unknown' });
    return helperJson({ error: 'unavailable' }, 503);
  }
  await markOpened(db, pass, now);
  return helperJson({ card, questions, notes });
}
