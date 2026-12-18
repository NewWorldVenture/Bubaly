// POST /api/helper-pass/<token>/forward — the helper asks the parents, because
// the card did not answer. Files the question (helper_pass_questions, written
// by the server alone), logs it and notifies every parent and adult; the
// answer comes back to the helper's screen, which polls for it. PUBLIC: the
// link token is the authorization; see ../route.ts.
import { NextRequest } from 'next/server';
import { createServiceClient } from '@/lib/supabase/server';
import { clientIp } from '@/lib/server/rate-limit';
import { enforceRequestRateLimit } from '@/lib/server/request-rate-limit';
import { MAX_SMALL_JSON_BYTES, readBoundedRequestJson } from '@/lib/server/bounded-request-body';
import { looksLikePassToken } from '@/lib/helpers/pass';
import {
  HELPER_IP_LIMITS, cleanHelperText, gateHelperPass, helperIpKey, helperJson, notifyParents,
  recordHelperEvent, tooManyResponse, type HelperQuestionView,
} from '@/lib/helpers/server';

export const runtime = 'nodejs';

export async function POST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!looksLikePassToken(token)) return helperJson({ error: 'not_found' }, 404);

  const db = createServiceClient();
  const limited = await enforceRequestRateLimit(db, helperIpKey('forward', clientIp(req.headers)), { limit: HELPER_IP_LIMITS.forward });
  if (!limited.ok) return tooManyResponse(limited.retryAfter);

  const body = await readBoundedRequestJson(req, MAX_SMALL_JSON_BYTES);
  if (!body.ok) return helperJson({ error: 'bad_request' }, 400);
  const question = cleanHelperText((body.value as { question?: unknown } | null)?.question, 500);
  if (!question) return helperJson({ error: 'bad_question' }, 400);

  const gate = await gateHelperPass(db, token, 'forward');
  if ('response' in gate) return gate.response;
  const { pass } = gate;

  const { data: row, error } = await db
    .from('helper_pass_questions')
    .insert({ pass_id: pass.id, family_id: pass.family_id, question })
    .select('id, question, answer, answered_at, created_at')
    .single();
  if (error || !row) {
    console.error('[helper-pass/forward] question not filed', { code: (error as { code?: string } | null)?.code });
    return helperJson({ error: 'unavailable' }, 503);
  }
  await recordHelperEvent(db, pass, 'forwarded', { detail: question });
  await notifyParents(db, pass, 'forwarded', question, row.id);

  const filed: HelperQuestionView = {
    id: row.id, question: row.question, answer: row.answer, answeredAt: row.answered_at, createdAt: row.created_at,
  };
  return helperJson({ question: filed }, 201);
}
