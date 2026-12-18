// POST /api/helper-pass/<token>/note — one line of the helper's shift log
// ("ate dinner", "meds given 7pm", "in bed 8:15"), kept on the pass's log for
// the parents. PUBLIC: the link token is the authorization; see ../route.ts.
import { NextRequest } from 'next/server';
import { createServiceClient } from '@/lib/supabase/server';
import { clientIp } from '@/lib/server/rate-limit';
import { enforceRequestRateLimit } from '@/lib/server/request-rate-limit';
import { MAX_SMALL_JSON_BYTES, readBoundedRequestJson } from '@/lib/server/bounded-request-body';
import { looksLikePassToken } from '@/lib/helpers/pass';
import {
  HELPER_IP_LIMITS, cleanHelperText, gateHelperPass, helperIpKey, helperJson, recordHelperEvent, tooManyResponse,
} from '@/lib/helpers/server';

export const runtime = 'nodejs';

export async function POST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!looksLikePassToken(token)) return helperJson({ error: 'not_found' }, 404);

  const db = createServiceClient();
  const limited = await enforceRequestRateLimit(db, helperIpKey('note', clientIp(req.headers)), { limit: HELPER_IP_LIMITS.note });
  if (!limited.ok) return tooManyResponse(limited.retryAfter);

  const body = await readBoundedRequestJson(req, MAX_SMALL_JSON_BYTES);
  if (!body.ok) return helperJson({ error: 'bad_request' }, 400);
  const text = cleanHelperText((body.value as { text?: unknown } | null)?.text, 500);
  if (!text) return helperJson({ error: 'bad_note' }, 400);

  const gate = await gateHelperPass(db, token, 'note');
  if ('response' in gate) return gate.response;

  // The note IS the write, so a lost row is a failure the helper is told about
  // (they can type it again), not a best-effort log line.
  const recorded = await recordHelperEvent(db, gate.pass, 'note', { detail: text });
  if (!recorded) return helperJson({ error: 'unavailable' }, 503);
  return helperJson({ ok: true, at: new Date().toISOString() }, 201);
}
