import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { bridgeEnrollment, familyBridgeEnabled } from '@/lib/bubaly-runtime/dispatch-client';
import { personalRuntimeConfig } from '@/lib/bubaly-runtime/personal-client';
import { readBoundedRequestJson, MAX_SMALL_JSON_BYTES } from '@/lib/server/bounded-request-body';
import { getUserContext } from '@/lib/supabase/auth';
import { createServiceClient } from '@/lib/supabase/server';

export const runtime = 'nodejs';

const noStore = { 'cache-control': 'no-store' };

/** Opt-in is offered only where the deployment allows it and the bot is configured. */
function available() {
  return bridgeEnrollment() === 'family-opt-in' && personalRuntimeConfig() !== null;
}

async function activeFamily() {
  const context = await getUserContext();
  if (!context || 'needsFamily' in context) return null;
  return { userId: context.user.id, familyId: context.active.familyId, isParent: context.active.role === 'parent' };
}

/** Whether this family's bot takes its own actions, and whether this person may change that. */
export async function GET() {
  const family = await activeFamily();
  if (!family) return NextResponse.json({ ok: false, code: 'unauthenticated' }, { status: 401, headers: noStore });
  try {
    const enabled = await familyBridgeEnabled(createServiceClient(), family.familyId);
    const open = available();
    return NextResponse.json({ ok: true, available: open, enabled: open && enabled, canChange: open && family.isParent }, { headers: noStore });
  } catch {
    return NextResponse.json({ ok: false, code: 'unavailable' }, { status: 503, headers: noStore });
  }
}

/** A parent turns the family's bot on or off. Off takes effect on the next request. */
export async function POST(request: Request) {
  if (request.headers.get('origin') !== new URL(request.url).origin) return NextResponse.json({ ok: false, code: 'cross_site' }, { status: 403, headers: noStore });
  const family = await activeFamily();
  if (!family) return NextResponse.json({ ok: false, code: 'unauthenticated' }, { status: 401, headers: noStore });
  if (!family.isParent) return NextResponse.json({ ok: false, code: 'parent_only' }, { status: 403, headers: noStore });
  if (!available()) return NextResponse.json({ ok: false, code: 'not_offered' }, { status: 409, headers: noStore });
  const parsed = await readBoundedRequestJson(request, MAX_SMALL_JSON_BYTES);
  const value = parsed.ok ? parsed.value : null;
  const body = value && typeof value === 'object' && !Array.isArray(value) ? value as { enabled?: unknown } : null;
  if (!body || typeof body.enabled !== 'boolean' || Object.keys(body).length !== 1) return NextResponse.json({ ok: false, code: 'unreadable' }, { status: 400, headers: noStore });
  const admin = createServiceClient() as unknown as SupabaseClient;
  const { error } = await admin.from('bubaly_bot_family_bridge').upsert({
    family_id: family.familyId, enabled: body.enabled, changed_by: family.userId, changed_at: new Date().toISOString(),
  }, { onConflict: 'family_id' });
  if (error) return NextResponse.json({ ok: false, code: 'unsaved' }, { status: 503, headers: noStore });
  return NextResponse.json({ ok: true, available: true, enabled: body.enabled, canChange: true }, { headers: noStore });
}
