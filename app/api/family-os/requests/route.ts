// POST /api/family-os/requests  { text }
// A signed-in member asks Bubaly, the family's Chief of Staff, for something.
// Answers 404 while the family's family OS switch is off.
import { NextResponse } from 'next/server';
import { getUserContext } from '@/lib/supabase/auth';
import { getTranslations } from '@/lib/i18n/server';
import { createServer, createServiceClient } from '@/lib/supabase/server';
import { readBoundedRequestJson, MAX_SMALL_JSON_BYTES } from '@/lib/server/bounded-request-body';
import { askChiefOfStaff } from '@/lib/family-os/server';
import { parseRequestBody, requestResponse } from '@/lib/family-os/http';

export const runtime = 'nodejs';
const noStore = { 'cache-control': 'no-store' };

export async function POST(request: Request) {
  const t = await getTranslations();
  if (request.headers.get('origin') !== new URL(request.url).origin) return NextResponse.json({ ok: false, code: 'cross_site' }, { status: 403, headers: noStore });
  const ctx = await getUserContext();
  if (!ctx || 'needsFamily' in ctx) return NextResponse.json({ ok: false, code: 'unauthenticated' }, { status: 401, headers: noStore });
  const body = await readBoundedRequestJson(request, MAX_SMALL_JSON_BYTES);
  const input = body.ok ? parseRequestBody(body.value) : null;
  if (!input) return NextResponse.json({ ok: false, code: 'invalid', message: t('familyOs.tellBubalyWhatYouNeed') }, { status: 400, headers: noStore });
  try {
    // The Chief of Staff's own records are written with the service client
    // (members may not write family_os_* rows); the specialists act through
    // the caller's own session, so they reach no more than the caller could.
    const session = { userId: ctx.user.id, role: ctx.active.role, db: await createServer() };
    const answer = await askChiefOfStaff(createServiceClient(), { familyId: ctx.active.familyId, memberId: ctx.active.member.id }, input.text, undefined, session);
    if (!answer.ok) return NextResponse.json({ ok: false, code: answer.reason }, { status: answer.reason === 'switch_off' ? 404 : 503, headers: noStore });
    return NextResponse.json({ ok: true, ...requestResponse(answer.result) }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, code: 'unavailable', message: t('familyOs.couldNotFinishNothingWasAdded') }, { status: 503, headers: noStore });
  }
}
