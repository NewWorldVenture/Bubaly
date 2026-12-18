// POST /api/helper-pass/<token>/ask — the helper asks the family's Chief of
// Staff a question, and it answers from the card and nothing else
// (lib/helpers/answer.ts). PUBLIC: the link token is the authorization; see
// ../route.ts.
//
// Every question is logged for the parents (topic + the question, capped). A
// question that reads as an emergency is also logged as one and puts a
// notification in front of every parent and adult straight away, while the
// helper's screen shows the call button first.
import { NextRequest } from 'next/server';
import { createServiceClient } from '@/lib/supabase/server';
import { clientIp } from '@/lib/server/rate-limit';
import { enforceRequestRateLimit } from '@/lib/server/request-rate-limit';
import { MAX_SMALL_JSON_BYTES, readBoundedRequestJson } from '@/lib/server/bounded-request-body';
import { getTranslations } from '@/lib/i18n/server';
import { looksLikePassToken } from '@/lib/helpers/pass';
import { loadHelperCard } from '@/lib/helpers/load-card';
import { answerHelperQuestion } from '@/lib/helpers/answer';
import {
  HELPER_IP_LIMITS, cleanHelperText, gateHelperPass, helperIpKey, helperJson, notifyParents,
  recordHelperEvent, tooManyResponse,
} from '@/lib/helpers/server';

export const runtime = 'nodejs';

export async function POST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!looksLikePassToken(token)) return helperJson({ error: 'not_found' }, 404);

  const db = createServiceClient();
  const limited = await enforceRequestRateLimit(db, helperIpKey('ask', clientIp(req.headers)), { limit: HELPER_IP_LIMITS.ask });
  if (!limited.ok) return tooManyResponse(limited.retryAfter);

  const body = await readBoundedRequestJson(req, MAX_SMALL_JSON_BYTES);
  if (!body.ok) return helperJson({ error: 'bad_request' }, 400);
  const question = cleanHelperText((body.value as { question?: unknown } | null)?.question, 500);
  if (!question) return helperJson({ error: 'bad_question' }, 400);

  const now = new Date();
  const gate = await gateHelperPass(db, token, 'ask', now);
  if ('response' in gate) return gate.response;
  const { pass } = gate;

  let card;
  try {
    card = await loadHelperCard(db, pass, now);
  } catch (e) {
    console.error('[helper-pass/ask] card read failed', { error: e instanceof Error ? e.message : 'unknown' });
    return helperJson({ error: 'unavailable' }, 503);
  }

  const answer = answerHelperQuestion(card, question, now);
  await recordHelperEvent(db, pass, 'asked', { topic: answer.topic, detail: question });
  if (answer.urgent) {
    await recordHelperEvent(db, pass, 'emergency', { topic: answer.topic, detail: question });
    await notifyParents(db, pass, 'emergency', question);
  }

  // The lines are catalogue keys; they are put into the helper's language
  // here, so the public screen ships no key it cannot name in advance.
  const t = await getTranslations();
  const text = answer.lines.map((line) => t(line.key, line.vars));
  return helperJson({ answer, text });
}
