import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { authenticatedPersonalRuntime } from '@/lib/bubaly-runtime/personal-server';
import { BOT_CHAT_MAX_TEXT, parseChatLines, parseChatTask, type BotChatTask } from '@/lib/bubaly-runtime/personal-chat';
import { readBotChatState } from '@/lib/family-os/bot-chat-access';
import { isKidRole, prepareKidTurn } from '@/lib/helpers/kid-bot-runtime';
import { getLocaleContext } from '@/lib/i18n/server';
import { MAX_SMALL_JSON_BYTES, readBoundedRequestJson } from '@/lib/server/bounded-request-body';
import { getUserContext } from '@/lib/supabase/auth';
import { createServiceClient } from '@/lib/supabase/server';

// A member's chat with their own Bubaly bot, through the same signed bridge as
// Bot setup and Bot Studio. The browser never names a bot, an account or the
// bot server: the server signs as the signed-in person, and the bot server
// answers for the bot bound to that account.
//
// A child or teen gets the helper rules on top (lib/helpers/kid-bot-runtime.ts):
// a code word is checked here and answered without the bot, a worry about the
// helper in charge goes to the parents first, and the bot is told only who is
// looking after them and until when.

export const runtime = 'nodejs';
export const maxDuration = 30;

const noStore = { 'cache-control': 'no-store' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TASK_ID = /^[\w-]{1,128}$/;

function refuse(code: string, status: number) {
  return NextResponse.json({ ok: false, code }, { status, headers: noStore });
}

/** The chat is open only for a signed-in member whose family has the bot switched on. */
async function admitted() {
  const context = await getUserContext();
  if (!context || 'needsFamily' in context) return { refusal: refuse('unauthenticated', 401) } as const;
  const state = await readBotChatState(context.active.familyId);
  if (state !== 'ready') return { refusal: refuse(state, state === 'unavailable' ? 503 : 403) } as const;
  return { context } as const;
}

export async function GET() {
  const gate = await admitted();
  if ('refusal' in gate) return gate.refusal;
  try {
    const { client, authority } = await authenticatedPersonalRuntime();
    const result = await client.history(authority) as { kind?: unknown; lines?: unknown };
    const lines = result?.kind === 'history' ? parseChatLines(result.lines) : null;
    if (!lines) return refuse('unconfirmed', 503);
    return NextResponse.json({ ok: true, lines }, { headers: noStore });
  } catch {
    return refuse('unconfirmed', 503);
  }
}

export async function POST(request: Request) {
  if (request.headers.get('origin') !== new URL(request.url).origin) return refuse('cross_site', 403);
  const gate = await admitted();
  if ('refusal' in gate) return gate.refusal;
  const parsed = await readBoundedRequestJson(request, MAX_SMALL_JSON_BYTES);
  const body = parsed.ok && parsed.value && typeof parsed.value === 'object' && !Array.isArray(parsed.value)
    ? parsed.value as Record<string, unknown> : null;
  const send = body?.action === 'send' && typeof body.text === 'string' && typeof body.clientNonce === 'string' &&
    Object.keys(body).length === 3 && body.text.trim().length > 0 && body.text.length <= BOT_CHAT_MAX_TEXT && UUID.test(body.clientNonce);
  const reply = body?.action === 'reply' && typeof body.taskId === 'string' && Object.keys(body).length === 2 && TASK_ID.test(body.taskId);
  if (!body || (!send && !reply)) return refuse('unreadable', 400);
  let fallback: string | null = null;
  try {
    const { client, authority } = await authenticatedPersonalRuntime();
    if (!send) {
      const result = await client.reply(authority, { taskId: body.taskId as string }) as { task?: unknown };
      const task = parseChatTask(result?.task);
      return task ? NextResponse.json({ ok: true, task }, { headers: noStore }) : refuse('unconfirmed', 503);
    }
    const message = { text: (body.text as string).trim(), clientNonce: body.clientNonce as string };
    const { active } = gate.context;
    // A child's or teen's own bot follows the helper rules (lib/helpers/kid-bot.ts).
    const turn = isKidRole(active.role)
      ? await prepareKidTurn(createServiceClient(), {
        familyId: active.familyId,
        timeZone: active.family.timezone,
        member: { id: active.member.id, role: active.role, displayName: active.member.display_name },
        text: message.text,
        messages: (await getLocaleContext()).messages,
      })
      : null;
    // A code word is checked here and never sent to the bot.
    if (turn?.kind === 'answer') return answeredHere(turn.text);
    fallback = turn?.fallback ?? null;
    let result: { task?: unknown };
    try {
      result = await client.chat(authority, turn ? { ...message, member: turn.member } : message) as { task?: unknown };
    } catch (error) {
      if (!turn) throw error;
      // A bot server from before the kid-bot rules refuses the extra field. The
      // same nonce makes this safe: if the first send did land, the bot server
      // replays it instead of taking the message twice.
      result = await client.chat(authority, message) as { task?: unknown };
    }
    const task = parseChatTask(result?.task);
    if (!task) return fallback ? answeredHere(fallback) : refuse('unconfirmed', 503);
    return NextResponse.json({ ok: true, task }, { headers: noStore });
  } catch {
    // The runtime's own failure stays on the server. A send that may have
    // reached the bot is never retried here: the screen says so instead. A
    // worried child whose parents were already told still hears that they know.
    return fallback ? answeredHere(fallback) : refuse('unconfirmed', 503);
  }
}

/** A finished reply written here, not by the bot: it is not kept in the bot's history. */
function answeredHere(text: string) {
  const task: BotChatTask = { id: 'here-' + randomUUID(), status: 'completed', settled: true, output: text, question: null, error: null };
  return NextResponse.json({ ok: true, task }, { headers: noStore });
}
