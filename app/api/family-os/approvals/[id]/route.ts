// POST /api/family-os/approvals/:id  { decision: 'approve' | 'reject', option? }
// A parent or adult picks one of the times Bubaly offered, or declines.
// The Chief of Staff checks the decider and re-checks the time before writing.
import { NextResponse, type NextRequest } from 'next/server';
import { getUserContext } from '@/lib/supabase/auth';
import { getTranslations } from '@/lib/i18n/server';
import { createServiceClient } from '@/lib/supabase/server';
import { readBoundedRequestJson, MAX_SMALL_JSON_BYTES } from '@/lib/server/bounded-request-body';
import { decideFamilyPlan } from '@/lib/family-os/server';
import { decideResponse, isUuid, parseDecisionBody } from '@/lib/family-os/http';

export const runtime = 'nodejs';
const noStore = { 'cache-control': 'no-store' };

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const t = await getTranslations();
  if (request.headers.get('origin') !== new URL(request.url).origin) return NextResponse.json({ ok: false, code: 'cross_site' }, { status: 403, headers: noStore });
  const ctx = await getUserContext();
  if (!ctx || 'needsFamily' in ctx) return NextResponse.json({ ok: false, code: 'unauthenticated' }, { status: 401, headers: noStore });
  const { id } = await params;
  const body = await readBoundedRequestJson(request, MAX_SMALL_JSON_BYTES);
  const input = body.ok ? parseDecisionBody(body.value) : null;
  if (!isUuid(id) || !input) return NextResponse.json({ ok: false, code: 'invalid' }, { status: 400, headers: noStore });
  try {
    const answer = await decideFamilyPlan(createServiceClient(), { familyId: ctx.active.familyId, memberId: ctx.active.member.id }, { approvalId: id, ...input });
    if (!answer.ok) return NextResponse.json({ ok: false, code: answer.reason }, { status: answer.reason === 'switch_off' ? 404 : 503, headers: noStore });
    const result = decideResponse(answer.result);
    return NextResponse.json({ ok: result.status !== 'error', ...result }, { status: result.status === 'error' ? 409 : 200, headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, code: 'unavailable', message: t('familyOs.couldNotFinishNothingWasAdded') }, { status: 503, headers: noStore });
  }
}
