import { NextResponse } from 'next/server';
import { authenticatedPersonalRuntime } from '@/lib/bubaly-runtime/personal-server';
import { readBoundedRequestJson, MAX_SMALL_JSON_BYTES } from '@/lib/server/bounded-request-body';
import type { SaveRequest } from '@/lib/bots/personalization';

export const runtime = 'nodejs';
export async function GET() {
  try {
    const { client, authority } = await authenticatedPersonalRuntime();
    return NextResponse.json(await client.read(authority), { headers: { 'cache-control': 'no-store' } });
  } catch {
    return NextResponse.json({ error: 'Bot Studio is unavailable.' }, { status: 503 });
  }
}
export async function POST(request: Request) {
  try {
    // Same-origin browser writes only. The authenticated authority remains server-owned.
    if (request.headers.get('origin') !== new URL(request.url).origin) return NextResponse.json({ kind: 'rejected' }, { status: 403 });
    const parsed = await readBoundedRequestJson(request, MAX_SMALL_JSON_BYTES);
    if (!parsed.ok) return NextResponse.json({ kind: 'rejected' }, { status: 400 });
    const { client, authority } = await authenticatedPersonalRuntime();
    return NextResponse.json(await client.save(authority, parsed.value as SaveRequest), { headers: { 'cache-control': 'no-store' } });
  } catch {
    return NextResponse.json({ kind: 'unknown' }, { status: 503 });
  }
}
