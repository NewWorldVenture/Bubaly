import { NextRequest, NextResponse } from 'next/server';
import { requireUserContext } from '@/lib/supabase/auth';
import { createServer, createServiceClient } from '@/lib/supabase/server';
import { scopeFromUserContext } from '@/lib/services/scope';
import { handleSnap, MAX_SNAP_FILES } from '@/lib/services/snap';
import { sanitizeUntrusted } from '@/lib/ai/safety/untrusted';
import { readBoundedRequestFormData } from '@/lib/server/bounded-request-body';
import { enforceAIRateLimit } from '@/lib/server/ai-rate-limit';
import { aal2Verdict } from '@/lib/auth/require-aal2';
import { assertAIAllowance } from '@/lib/server/ai-access';
import { withAiRequest } from '@/lib/ai/observability';
import { getLocaleContext } from '@/lib/i18n/server';
import { formatPaperworkAmount } from '@/lib/paperwork/triage';

// POST /api/snap — one tap: photos or a PDF in, the thing taken care of out.
// The browser shrinks photos before sending, because a Vercel function takes
// at most 4.5 MB per request.
export const runtime = 'nodejs';
export const maxDuration = 60;
const MAX_SNAP_REQUEST_BYTES = 4 * 1024 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function answer(body: Record<string, unknown>, status: number, headers?: Record<string, string>) {
  return NextResponse.json(body, { status, headers });
}

export async function POST(req: NextRequest) {
  let ctx: Awaited<ReturnType<typeof requireUserContext>>;
  try { ctx = await requireUserContext(); } catch { return answer({ ok: false, reason: 'signed_out', message: 'Sign in to snap.' }, 401); }
  // Guests only look; they do not add to the household.
  if (ctx.active.role === 'guest') return answer({ ok: false, reason: 'access_denied', message: 'Guests can look but not add things.' }, 403);
  try {
    const assurance = await aal2Verdict(ctx, 'documents', '/dashboard/snap');
    if (assurance.action === 'step_up') return answer({ ok: false, reason: 'step_up', stepUp: assurance.to, message: 'Confirm it is you first.' }, 403);
    if (!req.headers.get('content-type')?.startsWith('multipart/form-data')) return answer({ ok: false, reason: 'bad_request', message: 'Send a photo.' }, 400);

    const form = await readBoundedRequestFormData(req, MAX_SNAP_REQUEST_BYTES);
    if (!form.ok) {
      return answer({ ok: false, reason: form.reason === 'too_large' ? 'too_large' : 'bad_request', message: form.reason === 'too_large' ? 'That is too big. Try fewer pages at once.' : 'Send a photo.' }, 400);
    }
    if (form.value.get('expectedFamilyId') !== ctx.active.familyId || form.value.get('expectedUserId') !== ctx.user.id) {
      return answer({ ok: false, reason: 'context_changed', message: 'You switched families. Try again.' }, 409);
    }
    const captureId = String(form.value.get('captureId') ?? '');
    if (!UUID.test(captureId)) return answer({ ok: false, reason: 'bad_request', message: 'Send a photo.' }, 400);
    const files = form.value.getAll('file').filter((f): f is File => f instanceof File && f.size > 0);
    if (files.length === 0 || files.length > MAX_SNAP_FILES) {
      return answer({ ok: false, reason: 'bad_request', message: `Send 1 to ${MAX_SNAP_FILES} photos or PDFs at a time.` }, 400);
    }

    const db = await createServer();
    const limited = await enforceAIRateLimit(db, `snap:${ctx.user.id}`, { limit: 20 });
    if (!limited.ok) return answer({ ok: false, reason: 'rate_limited', message: 'That is a lot of photos. Give it a minute.' }, 429, { 'Retry-After': String(limited.retryAfter) });

    // Reading a photo is a model call, so the plan's monthly AI allowance
    // applies here as on every other helper, and the read is recorded where
    // the family's usage is counted.
    const access = await assertAIAllowance(ctx, { db });
    if (!access.ok) return answer({ ok: false, reason: access.code, message: access.error }, access.status);

    const inputs = await Promise.all(files.map(async (file) => ({
      name: sanitizeUntrusted(file.name, 255) || 'snap',
      mediaType: file.type.toLowerCase(),
      bytes: new Uint8Array(await file.arrayBuffer()),
    })));
    const scope = scopeFromUserContext(ctx, db);
    const { locale } = await getLocaleContext();
    const result = await withAiRequest(scope, { feature: 'snap.read', text: 'Read a snapped photo' }, async (obs) => {
      const handled = await handleSnap(scope, { captureId, files: inputs, source: 'app', money: (n) => formatPaperworkAmount(n, locale) }, { service: createServiceClient() });
      if (handled.ok && handled.data.model && !handled.data.replay) obs.used(handled.data.model);
      return handled;
    });
    if (result.ok) return answer({ ok: true, data: result.data }, 200);
    const status = result.reason === 'bad_request' ? 400 : result.reason === 'unreadable' && !result.retryable ? 422 : 503;
    return answer(result, status);
  } catch {
    console.error('[snap] request failed');
    return answer({ ok: false, reason: 'unavailable', message: 'Something went wrong. Try again.', retryable: true }, 503);
  }
}
