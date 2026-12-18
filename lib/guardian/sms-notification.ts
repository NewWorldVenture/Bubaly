import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/database.types';
import type { NotifyInput, NotifyResult } from '@/lib/services/notifications';
import { dayKeyInTz, hourInTz, scopeForSystem, scopeNow, zonedTimeMs } from '@/lib/services/scope';
import { ok, type ServiceResult, type ServiceScope } from '@/lib/services/types';
import { guardianSmsNotificationId } from './sms-receipt';
import { smsStep } from './sms-deadline';

type Client = SupabaseClient<Database>;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/**
 * How many notifications one communication may carry before the readback
 * refuses to reason about it: its own text/voicemail notice, a screened call's
 * notice, an emergency escalation's push. Fails closed past this.
 */
const RELATED_NOTIFICATIONS = 10;
function unavailable(): never { throw new Error('Guardian SMS notification unavailable'); }

export async function guardianSmsScope(client: Client, familyId: string, signal?: AbortSignal): Promise<ServiceScope> {
  const result = await smsStep(signal, current => client.from('families').select('id,timezone', { count: 'exact' })
    .eq('id', familyId).limit(2).retry(false).abortSignal(current));
  if (result.error || !Array.isArray(result.data) || result.data.length !== 1 || result.count !== 1
    || result.data[0].id !== familyId || (result.data[0].timezone !== null && typeof result.data[0].timezone !== 'string')) return unavailable();
  return scopeForSystem(client, result.data[0]);
}

/**
 * Guardian only: one notification, with a durable ID and exact readback.
 *
 * Family-wide (`recipients: 'family'`, the voicemail's and a version 1 text's
 * notice) unless `userId` is given: then one row addressed to that person
 * alone, and `recipients` names the one member it is for. `notificationId` is
 * the row's stable ID (a version 2 text names one per receipt AND recipient);
 * without it, the receipt's own family-wide ID as before.
 */
export async function notifyGuardianSms(scope: ServiceScope, input: NotifyInput, options: {
  receiptId: string; signal?: AbortSignal; beforeWrite: () => Promise<void>; userId?: string; notificationId?: string;
}): Promise<ServiceResult<NotifyResult>> {
  const { signal } = options;
  const personal = options.userId !== undefined;
  if (personal
    ? !Array.isArray(input.recipients) || input.recipients.length !== 1 || !UUID.test(input.recipients[0])
      || typeof options.userId !== 'string' || !options.userId || options.userId.length > 64 || /[\x00-\x1f\x7f]/.test(options.userId)
    : input.recipients !== 'family') return unavailable();
  if (input.type !== 'system' || input.relatedType !== 'guardian_communications'
    || !input.relatedId || !UUID.test(input.relatedId) || !input.title.trim()
    || (options.notificationId !== undefined && !UUID.test(options.notificationId))) return unavailable();
  const recipient = personal ? options.userId as string : null;
  const expected = { family_id: scope.familyId, user_id: recipient, type: 'system' as const, title: input.title.trim(),
    body: input.body?.trim() || null, related_type: 'guardian_communications', related_id: input.relatedId };
  const id = options.notificationId ?? guardianSmsNotificationId(options.receiptId);
  // The dedupe reads the relation (so a matching notification written before
  // this receipt's deterministic id existed still counts as this one and is not
  // announced twice), but only a row carrying THIS notification's title is a
  // copy of it. Other notifications legitimately share the communication: a
  // screened call writes its own "📞 Call from …" row against it, and a
  // voicemail that then found that row read it as a mismatched copy of itself
  // and failed forever, 503 on every retry. Only family-wide rows are read:
  // this notice is one (user_id null), and since 0388 a member's session can
  // file a notification addressed only to themselves, so their rows under this
  // communication (eleven of any title, or one with this title) made the read
  // refuse on every retry, and the family was never told of the text. A notice
  // to one person reads only rows addressed to that person, for the same reason.
  const read = async (): Promise<string | null> => {
    const result = await smsStep(signal, current => {
      const query = scope.db.from('notifications')
        .select('id,family_id,user_id,type,title,body,related_type,related_id,send_at', { count: 'exact' })
        .eq('family_id', scope.familyId).eq('related_type', expected.related_type).eq('related_id', expected.related_id);
      return (recipient === null ? query.is('user_id', null) : query.eq('user_id', recipient))
        .limit(RELATED_NOTIFICATIONS).retry(false).abortSignal(current);
    });
    if (result.error || !Array.isArray(result.data) || result.count !== result.data.length) return unavailable();
    const mine = result.data.filter(candidate => candidate.title === expected.title);
    if (mine.length > 1) return unavailable();
    if (!mine.length) return null;
    const row = mine[0];
    if (!UUID.test(row.id) || !Object.entries(expected).every(([key, value]) => row[key as keyof typeof row] === value)
      || typeof row.send_at !== 'string' || !Number.isFinite(Date.parse(row.send_at))) return unavailable();
    return row.id;
  };
  const existing = await read();
  if (existing) return ok({ created: 0, duplicates: 1, ids: [], skippedMemberIds: [], deferred: 0 });

  // Same family-local quiet-hours semantics as notify(), with bounded required
  // reads instead of a delayed fallback that might wake the family at night.
  const settings = await smsStep(signal, current => scope.db.from('family_ai_settings')
    .select('family_id,quiet_hours_start,quiet_hours_end', { count: 'exact' }).eq('family_id', scope.familyId)
    .limit(2).retry(false).abortSignal(current));
  if (settings.error || !Array.isArray(settings.data) || settings.count !== settings.data.length || settings.data.length > 1) return unavailable();
  const quiet = settings.data[0];
  if (quiet && (quiet.family_id !== scope.familyId || [quiet.quiet_hours_start, quiet.quiet_hours_end].some(value =>
    value !== null && (!Number.isInteger(value) || value < 0 || value > 23)))) return unavailable();
  const now = scopeNow(scope), hour = hourInTz(now, scope.tz);
  const start = quiet?.quiet_hours_start, end = quiet?.quiet_hours_end;
  // An emergency is the one message quiet hours must not hold until morning.
  const deferred = input.urgent !== true && typeof start === 'number' && typeof end === 'number' && start !== end && hour !== null
    && (start < end ? hour >= start && hour < end : hour >= start || hour < end);
  let sendAt = now.toISOString();
  if (deferred && typeof end === 'number') {
    const todayEnd = zonedTimeMs(dayKeyInTz(now, scope.tz), end, 0, scope.tz);
    const next = Number.isFinite(todayEnd) && todayEnd > now.getTime() ? todayEnd
      : zonedTimeMs(dayKeyInTz(new Date(now.getTime() + 86_400_000), scope.tz), end, 0, scope.tz);
    if (!Number.isFinite(next)) return unavailable();
    sendAt = new Date(next).toISOString();
  }
  await smsStep(signal, () => options.beforeWrite());
  try {
    await smsStep(signal, current => scope.db.from('notifications').insert({ ...expected, id, send_at: sendAt })
      .select('id').retry(false).abortSignal(current));
  } catch { /* A stable ID and exact readback reconcile a lost/duplicate insert. */ }
  if (await read() !== id) return unavailable();
  return ok({ created: 1, duplicates: 0, ids: [id], skippedMemberIds: [], deferred: deferred ? 1 : 0 });
}
