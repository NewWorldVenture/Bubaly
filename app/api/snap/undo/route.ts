import { NextRequest, NextResponse } from 'next/server';
import { requireUserContext } from '@/lib/supabase/auth';
import { createServer, createServiceClient } from '@/lib/supabase/server';
import { scopeFromUserContext } from '@/lib/services/scope';
import { undoSnap } from '@/lib/services/snap';
import { readBoundedRequestJson, MAX_SMALL_JSON_BYTES } from '@/lib/server/bounded-request-body';
import { aal2Verdict } from '@/lib/auth/require-aal2';

// POST /api/snap/undo { id } — take back everything one snap did.
export const runtime = 'nodejs';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function POST(req: NextRequest) {
  let ctx: Awaited<ReturnType<typeof requireUserContext>>;
  try { ctx = await requireUserContext(); } catch { return NextResponse.json({ ok: false, reason: 'signed_out' }, { status: 401 }); }
  if (ctx.active.role === 'guest') return NextResponse.json({ ok: false, reason: 'access_denied' }, { status: 403 });
  try {
    // Same gate as the snap itself: Paperwork is behind the documents step-up.
    const assurance = await aal2Verdict(ctx, 'documents', '/dashboard/snap');
    if (assurance.action === 'step_up') return NextResponse.json({ ok: false, reason: 'step_up', stepUp: assurance.to }, { status: 403 });
    const body = await readBoundedRequestJson(req, MAX_SMALL_JSON_BYTES);
    const id = body.ok && body.value && typeof body.value === 'object' ? (body.value as { id?: unknown }).id : null;
    if (typeof id !== 'string' || !UUID.test(id)) return NextResponse.json({ ok: false, reason: 'bad_request' }, { status: 400 });
    const db = await createServer();
    const result = await undoSnap(scopeFromUserContext(ctx, db), id, { service: createServiceClient() });
    return NextResponse.json(result, { status: result.ok ? 200 : result.reason === 'bad_request' ? 400 : 503 });
  } catch {
    console.error('[snap] undo failed');
    return NextResponse.json({ ok: false, reason: 'unavailable' }, { status: 503 });
  }
}
