import { NextResponse } from 'next/server';
import { runMemberBots } from '@/lib/messages/bot/run';
import { supabaseBotStore } from '@/lib/messages/bot/supabase-store';
import { createServer, createServiceClient } from '@/lib/supabase/server';
import { readBoundedRequestJson } from '@/lib/server/bounded-request-body';

export const runtime = 'nodejs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The sender's app calls this once after a message is delivered. Only the
// person who wrote the message can wake the bots for it, and only for a
// message they can still see; the bots then act within their own members'
// reach (run.ts). Repeats are harmless.
export async function POST(request: Request) {
  if (request.headers.get('origin') !== new URL(request.url).origin) return NextResponse.json({ ok: false, code: 'cross_site' }, { status: 403 });
  const parsed = await readBoundedRequestJson(request, 1_024);
  if (!parsed.ok) return NextResponse.json({ ok: false, code: parsed.reason }, { status: parsed.reason === 'too_large' ? 413 : 400 });
  const body = (parsed.value && typeof parsed.value === 'object' ? parsed.value : null) as { messageId?: unknown } | null;
  const messageId = typeof body?.messageId === 'string' && UUID.test(body.messageId) ? body.messageId : null;
  if (!messageId) return NextResponse.json({ ok: false, code: 'bad_request' }, { status: 400 });
  const supabase = await createServer();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ ok: false, code: 'unauthenticated' }, { status: 401 });
  const { data: message, error: readError } = await supabase.from('family_messages').select('id, sender_id, kind').eq('id', messageId).maybeSingle();
  if (readError) return NextResponse.json({ ok: false, code: 'unavailable' }, { status: 503 });
  if (!message || message.sender_id !== user.id || message.kind === 'bot_note') return NextResponse.json({ ok: false, code: 'not_yours' }, { status: 404 });
  try {
    const outcomes = await runMemberBots(supabaseBotStore(createServiceClient()), messageId);
    return NextResponse.json({ ok: true, outcomes: outcomes.map(({ member_id, kind, status, action_id }) => ({ member_id, kind, status, action_id })) },
      { headers: { 'cache-control': 'no-store' } });
  } catch {
    // Before the chat's database update the bot tables do not exist yet; the
    // message itself is already delivered, so the bots simply sit this one out.
    return NextResponse.json({ ok: false, code: 'unavailable' }, { status: 503 });
  }
}
