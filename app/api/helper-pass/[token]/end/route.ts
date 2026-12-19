// POST /api/helper-pass/<token>/end — "I'm done for today". The helper closes
// their own pass early: the link stops working at once, the log says so and
// every parent and adult is told. PUBLIC: the link token is the
// authorization; see ../route.ts.
import { NextRequest } from 'next/server';
import { createServiceClient } from '@/lib/supabase/server';
import { clientIp } from '@/lib/server/rate-limit';
import { enforceRequestRateLimit } from '@/lib/server/request-rate-limit';
import { looksLikePassToken } from '@/lib/helpers/pass';
import { SOURCE_MESSAGES, translate } from '@/lib/i18n/messages';
import {
  HELPER_IP_LIMITS, gateHelperPass, helperIpKey, helperJson, notifyParents, recordHelperEvent, tooManyResponse,
} from '@/lib/helpers/server';

export const runtime = 'nodejs';

export async function POST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!looksLikePassToken(token)) return helperJson({ error: 'not_found' }, 404);

  const db = createServiceClient();
  const limited = await enforceRequestRateLimit(db, helperIpKey('end', clientIp(req.headers)), { limit: HELPER_IP_LIMITS.end });
  if (!limited.ok) return tooManyResponse(limited.retryAfter);

  const gate = await gateHelperPass(db, token, 'end');
  if ('response' in gate) return gate.response;
  const { pass } = gate;

  const endedAt = new Date().toISOString();
  // Fenced on "not ended yet" in the same statement that reads the row back,
  // so a double tap ends the pass, logs it and tells the parents once.
  const { data: rows, error } = await db
    .from('helper_passes')
    .update({ ended_by_helper_at: endedAt })
    .eq('id', pass.id)
    .is('ended_by_helper_at', null)
    .is('revoked_at', null)
    .select('id');
  if (error) {
    console.error('[helper-pass/end] could not end the pass', { code: (error as { code?: string }).code });
    return helperJson({ error: 'unavailable' }, 503);
  }
  if (!rows || rows.length === 0) return helperJson({ error: 'ended' }, 410);

  await recordHelperEvent(db, pass, 'ended_by_helper');
  await notifyParents(db, pass, 'ended', translate(SOURCE_MESSAGES, 'helpers.notifyEndedBody', { name: pass.helper_name }));
  return helperJson({ ok: true, endedAt });
}
