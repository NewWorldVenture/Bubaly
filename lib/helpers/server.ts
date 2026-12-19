// lib/helpers/server.ts — the server half of a helper pass link (server only).
//
// A helper (babysitter, grandparent, tutor, house sitter) has no session. The
// link /h/<token> IS the authorization, so every public read and write for a
// pass starts here:
//
//   findUsablePass   token → the pass row, or why it does not work. The token
//                    is shape-checked before anything is read, looked up by its
//                    SHA-256 hash (only the hash is stored), then judged by the
//                    clock (lib/helpers/pass.ts) and by the family's standing.
//   recordHelperEvent  the pass's log, which the parents read. Best-effort: a
//                    lost log row is reported, never turned into a failure the
//                    helper sees.
//   notifyParents    an in-app notification to each parent or adult of the
//                    family, through notify() (quiet hours, duplicate guard;
//                    the push cron delivers it to their phones).
//                    Best-effort; never throws.
//   limitHelperPass  a per-pass rate limit, on top of the per-address limit
//                    each route applies before it reads anything.
//
// `db` is always the service-role client: the helper has no row-level
// identity, and the token check above is what stands in for one.

import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/database.types';
import { createServiceClient } from '@/lib/supabase/server';
import { familyLockedCode } from '@/lib/server/account-standing';
import { enforceRequestRateLimit } from '@/lib/server/request-rate-limit';
import { SOURCE_MESSAGES, translate } from '@/lib/i18n/messages';
import { notify } from '@/lib/services/notifications';
import { systemScopeForFamily } from '@/lib/services/scope';
import { looksLikePassToken, passState, type HelperPassRow } from './pass';
import { hashPassToken } from './token';
import type { HelperEventKind } from './types';

type DB = SupabaseClient<Database>;

/** The pass row as the public routes read it: the card's row plus when it was last opened. */
export type UsablePass = HelperPassRow & { last_opened_at: string | null };

export type PassRefusal = 'not_found' | 'scheduled' | 'ended' | 'revoked' | 'locked' | 'unavailable';

export type FoundPass =
  | { pass: UsablePass }
  | { error: PassRefusal; startsAt?: string };

const PASS_COLUMNS =
  'id, family_id, template, helper_name, covered_member_ids, sections, starts_at, ends_at, code_word, parent_note, revoked_at, ended_by_helper_at, last_opened_at';

/**
 * The pass a token opens, if it opens one now.
 *
 * - A malformed token is `not_found` without a read: nothing a guess could
 *   learn, and nothing to spend a query on.
 * - An unknown hash is `not_found` too. The distinct states (`scheduled`,
 *   `ended`, `revoked`) are only ever answered after the hash matched, so they
 *   tell a holder of a real link what happened and tell a guesser nothing.
 * - `locked` is a family whose account is closed or past an unpaid trial.
 * - `unavailable` is a read that failed: retryable, never "this link is dead".
 */
export async function findUsablePass(db: DB, token: unknown, now: Date = new Date()): Promise<FoundPass> {
  if (!looksLikePassToken(token)) return { error: 'not_found' };
  const { data, error } = await db
    .from('helper_passes')
    .select(PASS_COLUMNS)
    .eq('token_hash', hashPassToken(token))
    .maybeSingle();
  if (error) {
    console.error('[helpers] pass read failed', { code: (error as { code?: string }).code });
    return { error: 'unavailable' };
  }
  if (!data) return { error: 'not_found' };
  const pass = data as unknown as UsablePass;
  const state = passState(pass, now);
  if (state === 'scheduled') return { error: 'scheduled', startsAt: pass.starts_at };
  if (state !== 'active') return { error: state };
  let locked;
  try {
    locked = await familyLockedCode(db, pass.family_id);
  } catch (e) {
    console.error('[helpers] family standing read failed', { error: e instanceof Error ? e.message : 'unknown' });
    return { error: 'unavailable' };
  }
  if (locked) return { error: 'locked' };
  return { pass };
}

/** The HTTP status each refusal answers with. */
export function refusalStatus(error: PassRefusal): number {
  switch (error) {
    case 'not_found': return 404;
    case 'scheduled': return 403;
    case 'ended':
    case 'revoked': return 410;
    case 'locked': return 403;
    default: return 503;
  }
}

/** Headers every public helper-pass answer carries: never cached, never leaks the link as a referrer. */
export const HELPER_RESPONSE_HEADERS: Readonly<Record<string, string>> = {
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow',
};

/** Longest text a log row keeps (the column holds 2,000). */
const DETAIL_MAX = 500;

/** Append to the pass's log. Best-effort: reports a lost row, never throws. */
export async function recordHelperEvent(
  db: DB,
  pass: Pick<HelperPassRow, 'id' | 'family_id'>,
  kind: HelperEventKind,
  extra: { topic?: string | null; detail?: string | null } = {},
): Promise<boolean> {
  try {
    const { error } = await db.from('helper_pass_events').insert({
      pass_id: pass.id,
      family_id: pass.family_id,
      kind,
      topic: extra.topic ? extra.topic.slice(0, 40) : null,
      detail: extra.detail ? extra.detail.slice(0, DETAIL_MAX) : null,
    });
    if (error) {
      console.error('[helpers] event not recorded', { kind, code: (error as { code?: string }).code });
      return false;
    }
    return true;
  } catch (e) {
    console.error('[helpers] event write threw', { kind, error: e instanceof Error ? e.message : 'unknown' });
    return false;
  }
}

export type ParentNoticeKind = 'forwarded' | 'emergency' | 'ended';

const NOTICE_TITLE_KEYS: Record<ParentNoticeKind, string> = {
  forwarded: 'helpers.notifyForwardedTitle',
  emergency: 'helpers.notifyEmergencyTitle',
  ended: 'helpers.notifyEndedTitle',
};

/**
 * Tell the family's parents and adults, in the app (and on their phones, once
 * the push cron picks the row up), through notify(): one row per manager with
 * a login, so a child's bell never shows a sitter's emergency, and the
 * family's quiet hours and the unread-duplicate guard apply.
 *
 * - emergency: urgent (no quiet-hours hold); one unread emergency per pass,
 *   since the rest are in the pass's log.
 * - forwarded: urgent too, since the helper is waiting on the answer now;
 *   keyed by the question, so every question reaches the parents.
 * - ended: a courtesy notice, held through quiet hours; keyed by its title,
 *   so an unread emergency on the same pass does not swallow it.
 *
 * The rows are written in the source locale, as every server-written
 * notification is (lib/server/notifications.ts: no per-member language column
 * exists yet). Never throws; answers how many rows landed.
 */
export async function notifyParents(
  db: DB,
  pass: Pick<HelperPassRow, 'id' | 'family_id' | 'helper_name'>,
  kind: ParentNoticeKind,
  text: string,
  questionId?: string,
): Promise<number> {
  try {
    const scope = await systemScopeForFamily(db, pass.family_id);
    if (!scope) return 0;
    const sent = await notify(scope, {
      recipients: 'managers',
      type: 'system',
      title: translate(SOURCE_MESSAGES, NOTICE_TITLE_KEYS[kind], { name: pass.helper_name }),
      body: text.slice(0, 500) || null,
      relatedType: kind === 'forwarded' && questionId ? 'helper_pass_questions' : 'helper_passes',
      relatedId: kind === 'forwarded' ? (questionId ?? pass.id) : kind === 'emergency' ? pass.id : null,
      urgent: kind !== 'ended',
    });
    if (!sent.ok) {
      console.error('[helpers] parent notification not written', { kind });
      return 0;
    }
    return sent.data.created;
  } catch (e) {
    console.error('[helpers] parent notification threw', { kind, error: e instanceof Error ? e.message : 'unknown' });
    return 0;
  }
}

/** What a helper does, each with its own per-address and per-pass ceiling. */
export type HelperAction = 'open' | 'ask' | 'forward' | 'note' | 'end';

/** Requests per minute from one address, checked before any read. */
export const HELPER_IP_LIMITS: Readonly<Record<HelperAction, number>> = {
  open: 30,
  ask: 15,
  forward: 6,
  note: 15,
  end: 5,
};

/** Requests per pass per ten minutes, checked once the pass is known. */
export const HELPER_PASS_LIMITS: Readonly<Record<HelperAction, number>> = {
  open: 120,
  ask: 40,
  forward: 10,
  note: 30,
  end: 5,
};

export function helperIpKey(action: HelperAction, ip: string): string {
  return `helper-${action}:ip:${ip}`;
}

/** The per-pass limit: one pass cannot flood its family's log or bell, from any number of addresses. */
export async function limitHelperPass(
  passId: string,
  action: HelperAction,
): Promise<{ ok: true } | { ok: false; retryAfter: number }> {
  // Always the service client: the helper has no session, and the shared
  // limiter refuses a session client (tests/a-signed-in-rate-limit-key-names-the-caller.test.ts).
  return enforceRequestRateLimit(createServiceClient(), `helper-${action}:pass:${passId}`, {
    limit: HELPER_PASS_LIMITS[action],
    windowMs: 10 * 60_000,
  });
}

/** The newest questions a helper sent the parents, with any answer. */
export type HelperQuestionView = {
  id: string;
  question: string;
  answer: string | null;
  answeredAt: string | null;
  createdAt: string;
};

/** Mark the pass opened at most once per half hour, and log the opening when it is marked. */
export async function markOpened(db: DB, pass: UsablePass, now: Date = new Date()): Promise<void> {
  const last = pass.last_opened_at ? Date.parse(pass.last_opened_at) : NaN;
  if (Number.isFinite(last) && now.getTime() - last < 30 * 60_000) return;
  const cutoff = new Date(now.getTime() - 30 * 60_000).toISOString();
  try {
    // Conditional, so two tabs opening at once log one opening, not two.
    const { data, error } = await db
      .from('helper_passes')
      .update({ last_opened_at: now.toISOString() })
      .eq('id', pass.id)
      .or(`last_opened_at.is.null,last_opened_at.lt.${cutoff}`)
      .select('id');
    if (error) {
      console.error('[helpers] could not mark the pass opened', { code: (error as { code?: string }).code });
      return;
    }
    if (data && data.length > 0) await recordHelperEvent(db, pass, 'opened');
  } catch (e) {
    console.error('[helpers] marking the pass opened threw', { error: e instanceof Error ? e.message : 'unknown' });
  }
}

/** A JSON answer with the helper headers. */
export function helperJson(body: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...HELPER_RESPONSE_HEADERS, ...extraHeaders },
  });
}

/** The refusal for a pass that does not open now: the state, and nothing about the family. */
export function refusalResponse(found: { error: PassRefusal; startsAt?: string }): Response {
  const body: Record<string, string> = { error: found.error };
  if (found.error === 'scheduled' && found.startsAt) body.startsAt = found.startsAt;
  return helperJson(body, refusalStatus(found.error));
}

/** Too many requests, from one address or on one pass. */
export function tooManyResponse(retryAfter: number): Response {
  return helperJson({ error: 'rate_limited' }, 429, { 'Retry-After': String(Math.max(1, retryAfter)) });
}

/**
 * The token → a usable pass, with the per-pass limit applied, or the response
 * to send instead. The caller has already applied the per-address limit.
 */
export async function gateHelperPass(
  db: DB,
  token: unknown,
  action: HelperAction,
  now: Date = new Date(),
): Promise<{ pass: UsablePass } | { response: Response }> {
  const found = await findUsablePass(db, token, now);
  if ('error' in found) return { response: refusalResponse(found) };
  const limited = await limitHelperPass(found.pass.id, action);
  if (!limited.ok) return { response: tooManyResponse(limited.retryAfter) };
  return { pass: found.pass };
}

/** A helper's free text: trimmed, control characters dropped, within `max`. Null when empty or too long. */
export function cleanHelperText(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  // eslint-disable-next-line no-control-regex
  const text = value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
  if (!text || text.length > max) return null;
  return text;
}

/** The helper's questions to the parents, newest first, or null when the read failed. */
export async function readHelperQuestions(
  db: DB,
  pass: Pick<HelperPassRow, 'id' | 'family_id'>,
): Promise<HelperQuestionView[] | null> {
  const { data, error } = await db
    .from('helper_pass_questions')
    .select('id, question, answer, answered_at, created_at')
    .eq('pass_id', pass.id)
    .eq('family_id', pass.family_id)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(50);
  if (error) {
    console.error('[helpers] questions read failed', { code: (error as { code?: string }).code });
    return null;
  }
  return (data ?? []).map((q) => ({
    id: q.id, question: q.question, answer: q.answer, answeredAt: q.answered_at, createdAt: q.created_at,
  }));
}

/**
 * The helper's own shift-log lines, newest first, or null when the read failed.
 * Only `note` events: the rest of the log (what they asked, when they opened
 * the card) is the parents' to read, not theirs.
 */
export async function readHelperNotes(
  db: DB,
  pass: Pick<HelperPassRow, 'id' | 'family_id'>,
): Promise<{ text: string; at: string }[] | null> {
  const { data, error } = await db
    .from('helper_pass_events')
    .select('id, detail, created_at')
    .eq('pass_id', pass.id)
    .eq('family_id', pass.family_id)
    .eq('kind', 'note')
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(30);
  if (error) {
    console.error('[helpers] notes read failed', { code: (error as { code?: string }).code });
    return null;
  }
  return (data ?? []).filter((n) => n.detail).map((n) => ({ text: n.detail as string, at: n.created_at }));
}
