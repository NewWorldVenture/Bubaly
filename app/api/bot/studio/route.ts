import { NextResponse } from 'next/server';
import { authenticatedPersonalRuntime } from '@/lib/bubaly-runtime/personal-server';
import { readBoundedRequestJson, MAX_SMALL_JSON_BYTES } from '@/lib/server/bounded-request-body';
import { createServer } from '@/lib/supabase/server';
import type { SaveRequest } from '@/lib/bots/personalization';

export const runtime = 'nodejs';

async function signedIn() {
  const supabase = await createServer();
  const { data: { user } } = await supabase.auth.getUser();
  return !!user;
}

export async function GET() {
  if (!await signedIn()) return NextResponse.json({ ok: false, code: 'unauthenticated' }, { status: 401 });
  try {
    const { client, authority } = await authenticatedPersonalRuntime();
    return NextResponse.json(await client.read(authority), { headers: { 'cache-control': 'no-store' } });
  } catch {
    return NextResponse.json({ ok: false, code: 'unavailable' }, { status: 503 });
  }
}
export async function POST(request: Request) {
  // Same-origin browser writes only. The authenticated authority remains server-owned.
  if (request.headers.get('origin') !== new URL(request.url).origin) return NextResponse.json({ ok: false, kind: 'rejected', code: 'cross_site' }, { status: 403 });
  if (!await signedIn()) return NextResponse.json({ ok: false, kind: 'rejected', code: 'unauthenticated' }, { status: 401 });
  const parsed = await readBoundedRequestJson(request, MAX_SMALL_JSON_BYTES);
  if (!parsed.ok) return NextResponse.json({ ok: false, kind: 'rejected', code: 'unreadable' }, { status: 400 });
  try {
    const { client, authority } = await authenticatedPersonalRuntime();
    return NextResponse.json(await client.save(authority, parsed.value as SaveRequest), { headers: { 'cache-control': 'no-store' } });
  } catch {
    return NextResponse.json({ ok: false, kind: 'unknown', code: 'unconfirmed' }, { status: 503 });
  }
}
