import { NextResponse } from 'next/server';
import { ensureAuthenticatedPersonalBot } from '@/lib/bubaly-runtime/personal-server';

export const runtime = 'nodejs';
export async function POST(request: Request) {
  if (request.headers.get('origin') !== new URL(request.url).origin) return NextResponse.json({ state: 'retry' }, { status: 403 });
  try {
    const target = await ensureAuthenticatedPersonalBot();
    return NextResponse.json({ state: 'ready', target }, { headers: { 'cache-control': 'no-store' } });
  } catch { return NextResponse.json({ state: 'retry' }, { status: 503 }); }
}
