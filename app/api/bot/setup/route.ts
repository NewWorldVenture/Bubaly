import { NextResponse } from 'next/server';
import { ensureAuthenticatedPersonalBot } from '@/lib/bubaly-runtime/personal-server';
import { createServer } from '@/lib/supabase/server';

export const runtime = 'nodejs';
export async function POST(request: Request) {
  if (request.headers.get('origin') !== new URL(request.url).origin) return NextResponse.json({ ok: false, state: 'retry', code: 'cross_site' }, { status: 403 });
  const supabase = await createServer();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ ok: false, state: 'retry', code: 'unauthenticated' }, { status: 401 });
  try {
    const target = await ensureAuthenticatedPersonalBot();
    return NextResponse.json({ state: 'ready', target }, { headers: { 'cache-control': 'no-store' } });
  } catch {
    // The runtime's own failure stays on the server; the browser retries the same bot.
    return NextResponse.json({ ok: false, state: 'retry', code: 'unconfirmed' }, { status: 503 });
  }
}
