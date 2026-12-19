// Reminders — written to `public.family_reminders` and nowhere else.
//
// The repo has two reminder tables. `public.reminders` (0002) is what the AI
// action layer, the autopilot executor and the briefing still write and read;
// `public.family_reminders` (0014) is what the reminders module, the toolbox
// and the concierge use. A reminder the assistant created was therefore
// invisible in the module the family actually opens. The implementation map's
// decision D4 makes `family_reminders` canonical: everything here writes
// there, and `public.reminders` stays in place as read-only legacy (the
// additive-only migration rule) until its readers are retargeted.
//
// Column ownership, verified against 0014: `created_by` and `assigned_to_id`
// reference `auth.users`, while `member_id` references `family_members`. A
// reminder for a managed child profile (no login) therefore carries
// `member_id` with a null `assigned_to_id` — which is why both are resolved
// separately instead of writing one id into both.
import 'server-only';
import { nextRemindAt } from '@/lib/reminders/details';
import type { Tables } from '@/lib/database.types';
import { describeDbError } from '@/lib/supabase/errors';
import { recordActivitySafely } from '../activity';
import { keyedProbe, sameId, sameInstant, withIdempotency, type KeyedCreateOptions } from '../idempotency';
import { familyInstant } from '@/lib/time/civil';
import { readVisibleReminders, reminderCardsReader } from '@/lib/autopilot/reminder-cards';
import { mintSuggestionReminderKey, mintSuggestionSourceTag } from '@/lib/autopilot/reminder-key';
import { scopeNow } from '../scope';
import { getTranslations } from '@/lib/i18n/server';
import { fail, ok, SERVICE_CODES, type ServiceResult, type ServiceScope } from '../types';
import { REMINDER_NOT_FOUND, requireShownReminder, shownReminders } from './shown';
import { releaseReminderImage } from '@/lib/reminders/image';

export type FamilyReminder = Tables<'family_reminders'>;

const KINDS = ['time', 'location', 'recurring', 'medication', 'bill', 'school', 'chore'];
const RECURRENCES = ['none', 'daily', 'weekdays', 'weekly', 'biweekly', 'monthly', 'yearly'];
const PRIORITIES = ['low', 'medium', 'high', 'urgent'];

export type CreateReminderInput = {
  title: string;
  remindAt?: string | null;
  notes?: string | null;
  kind?: string;
  recurrence?: string;
  priority?: string;
  /** `family_members.id` — who the reminder is about. */
  memberId?: string | null;
  /** `auth.users.id` — who gets pinged. Null for a managed profile. */
  assignedToUserId?: string | null;
  locationName?: string | null;
  tags?: string[];
  /** True when the assistant proposed this rather than a person asking for it. */
  aiSuggested?: boolean;
};

/** The composition this create writes, excluding lifecycle and actor columns. */
type ReminderContent = Pick<FamilyReminder,
  'title' | 'notes' | 'kind' | 'remind_at' | 'location_name' | 'recurrence' | 'priority'
  | 'assigned_to_id' | 'member_id' | 'ai_suggested' | 'tags'>;

/** Compare the saved row with the normalized requested composition, without logging its text. */
function reminderDrift(stored: FamilyReminder, wanted: ReminderContent): string[] {
  const drift: string[] = [];
  if (stored.title !== wanted.title) drift.push('title');
  if ((stored.notes ?? null) !== wanted.notes) drift.push('notes');
  if (stored.kind !== wanted.kind) drift.push('kind');
  if (!sameInstant(stored.remind_at, wanted.remind_at)) drift.push('remind_at');
  if ((stored.location_name ?? null) !== wanted.location_name) drift.push('location_name');
  if (stored.recurrence !== wanted.recurrence) drift.push('recurrence');
  if (stored.priority !== wanted.priority) drift.push('priority');
  if (!sameId(stored.assigned_to_id, wanted.assigned_to_id)) drift.push('assigned_to_id');
  if (!sameId(stored.member_id, wanted.member_id)) drift.push('member_id');
  if (stored.ai_suggested !== wanted.ai_suggested) drift.push('ai_suggested');
  const storedTags = stored.tags ?? [];
  if (storedTags.length !== wanted.tags.length || storedTags.some((tag, i) => tag !== wanted.tags[i])) drift.push('tags');
  return drift;
}

/**
 * A `remindAt` as an instant. A zone-less value — the school desk's
 * `${date}T09:00:00` for a permission slip or a fee, a template's
 * `localTime(dayKey, 7, 0)`, the assistant's `2026-10-12T09:00:00.000` — is a
 * reading on the FAMILY's clock, by the one rule `lib/time/civil.ts` states
 * for every such string, the calendar's included: a fraction is still a
 * reading (it used to miss the pattern and fall through to `Date.parse`, the
 * HOST's clock — 09:00Z for a Los Angeles 9am), a date that does not exist is
 * refused rather than rolled into the next month, and the DST gap and fold
 * resolve as RFC 5545 does. A bare date is the start of the family's day; an
 * offset or `Z` is kept as written. Nothing else is accepted.
 */
function resolveRemindAt(value: string, tz: string): string | null {
  const at = familyInstant(value, tz);
  return at ? at.toISOString() : null;
}

/**
 * A guest views the family's reminders and changes none of them: the permission
 * matrix (supabase/seed.sql) gives a guest no create, update or delete on
 * reminders, and the trust engine gives a guest's assistant `['view']`. RLS on
 * family_reminders is plain `is_family_member` and no guest-write trigger
 * covers it (0464 guards the legacy `reminders`), so it is decided here, for
 * the page's actions and every assistant, approval and replay path alike — as
 * lib/services/tasks decides it for to-dos. The database half needs a schema
 * change. On an id, it is asked after the reminder is admitted, so a reminder
 * the guest may not be shown still answers as an unknown id (./shown.ts).
 */
async function refuseGuestWrite(scope: ServiceScope): Promise<ServiceResult<never> | null> {
  if (scope.role !== 'guest') return null;
  return fail((await getTranslations())('actionRefusal.notAllowed'), { code: SERVICE_CODES.denied });
}

export async function createReminder(
  scope: ServiceScope,
  input: CreateReminderInput,
  opts: KeyedCreateOptions = {},
): Promise<ServiceResult<FamilyReminder>> {
  const refused = await refuseGuestWrite(scope);
  if (refused) return refused;
  const title = input.title?.trim() ?? '';
  if (!title) return fail('A reminder needs a title.', { code: SERVICE_CODES.invalidInput });

  let remindAt: string | null = null;
  if (input.remindAt) {
    remindAt = resolveRemindAt(input.remindAt, scope.tz);
    if (!remindAt) return fail('That reminder time could not be understood.', { code: SERVICE_CODES.invalidInput });
  }

  const kind = input.kind && KINDS.includes(input.kind) ? input.kind : 'time';
  const recurrence = input.recurrence && RECURRENCES.includes(input.recurrence) ? input.recurrence : 'none';
  const priority = input.priority && PRIORITIES.includes(input.priority) ? input.priority : 'medium';

  // A location reminder without a place, or a time reminder without a time, is
  // a reminder that can never fire. Refuse it rather than storing a dud.
  if (kind === 'location' && !input.locationName?.trim()) {
    return fail('A location reminder needs a place.', { code: SERVICE_CODES.invalidInput });
  }
  // A RECURRING one needs a time just as much, and used to be exempt from this
  // check. `listDue` filters `remind_at is not null`, and `nextRemindAt` takes
  // the current `remind_at` as the point to count forward from — so a repeating
  // reminder with no first occurrence has neither a time to fire at nor a way
  // to compute one. "Remind me every day to stretch" reached `reminders.create`
  // with no `remind_at`, was stored, and never fired. Nothing surfaced it,
  // because a reminder that is silently never due looks exactly like one whose
  // time has not come.
  if (kind !== 'location' && !remindAt) {
    return fail('A reminder needs a time — even a repeating one needs its first occurrence.', { code: SERVICE_CODES.invalidInput });
  }

  const wanted: ReminderContent = {
    title,
    notes: input.notes?.trim() || null,
    kind,
    remind_at: remindAt,
    location_name: input.locationName?.trim() || null,
    recurrence,
    priority,
    assigned_to_id: input.assignedToUserId ?? null,
    member_id: input.memberId ?? null,
    ai_suggested: input.aiSuggested ?? scope.actorKind === 'ai',
    tags: input.tags ?? [],
  };

  return withIdempotency<FamilyReminder>(
    scope,
    {
      operation: 'reminders.createReminder',
      input: { title, remindAt, memberId: input.memberId ?? null },
      // 0256: the retried call finds the row it wrote, not a same-titled
      // reminder somebody set by hand at the same minute.
      find: keyedProbe(scope, 'family_reminders', 'reminder'),
      // A browser composition opts in; operation-key callers retain their saved outcome.
      changedRetry: opts.rejectChangedRetry ? {
        drift: (stored) => reminderDrift(stored, wanted),
        message: () => 'An earlier try already saved this reminder. Nothing was added or changed this time.',
        id: (stored) => stored.id,
      } : undefined,
    },
    async (key) => {
      if (input.memberId != null) {
        const { data: members, error: memberError } = await scope.db
          .from('family_members')
          .select('id,family_id')
          .eq('family_id', scope.familyId)
          .eq('id', input.memberId)
          .limit(1);
        if (memberError) {
          return fail(describeDbError(memberError, 'Could not verify that reminder member.'), { code: SERVICE_CODES.db });
        }
        const member = Array.isArray(members) ? members[0] : null;
        if (!member || typeof member !== 'object' || Array.isArray(member)
          || typeof member.id !== 'string' || typeof member.family_id !== 'string'
          || !sameId(member.id, input.memberId) || !sameId(member.family_id, scope.familyId)) {
          return fail('That reminder member could not be verified in this family.', { code: SERVICE_CODES.denied });
        }
      }

      const { data, error } = await scope.db
        .from('family_reminders')
        .insert({
          family_id: scope.familyId,
          ...wanted,
          status: 'active',
          // created_by / assigned_to_id → auth.users; member_id → family_members.
          created_by: scope.userId,
          idempotency_key: key,
        })
        .select('*')
        .single();
      if (error || !data) {
        console.error('[service:reminders] create failed', error);
        return fail(describeDbError(error, 'Could not set that reminder.'), { code: SERVICE_CODES.db });
      }

      await recordActivitySafely(scope, {
        agent: 'reminders',
        action: 'create',
        title: `Set a reminder: "${title}"`,
        detail: remindAt,
        href: '/dashboard/reminders',
        memberId: input.memberId ?? null,
      });
      return ok(data);
    },
  );
}

/**
 * Complete a reminder.
 *
 * A recurring reminder is not finished when it fires — it rolls forward to its
 * next occurrence and stays active, using `nextRemindAt`
 * (`lib/reminders/details.ts`), the same advance the module uses. Completing
 * it outright would silently cancel a daily medication reminder the first time
 * someone ticked it off.
 */
/**
 * A fresh family-scoped reminder this service caller may act on: one the
 * reader's rule shows them (./shown.ts shownReminders, the asker of an
 * approved request included). Any other id answers what an unknown id
 * answers, word for word; a failed read of the row or of its cards refuses.
 */
async function loadVisibleReminderForMutation(scope: ServiceScope, reminderId: string): Promise<ServiceResult<FamilyReminder>> {
  const { data, error } = await scope.db.from('family_reminders').select('*')
    .eq('id', reminderId).eq('family_id', scope.familyId).maybeSingle();
  if (error) {
    console.error('[service:reminders] mutation admission read failed', error);
    return fail(describeDbError(error, 'Could not load that reminder.'), { code: SERVICE_CODES.db, retryable: true });
  }
  if (!data) return fail(REMINDER_NOT_FOUND, { code: SERVICE_CODES.notFound });
  const shown = await shownReminders(scope, [data]);
  if (!shown.ok) return shown;
  if (shown.data.length !== 1) return fail(REMINDER_NOT_FOUND, { code: SERVICE_CODES.notFound });
  return ok(data);
}

export async function completeReminder(scope: ServiceScope, reminderId: string): Promise<ServiceResult<FamilyReminder>> {
  const admitted = await loadVisibleReminderForMutation(scope, reminderId);
  if (!admitted.ok) return admitted;
  const refused = await refuseGuestWrite(scope);
  if (refused) return refused;
  const existing = admitted.data;

  const now = scopeNow(scope).toISOString();
  const rollForward = existing.remind_at && existing.recurrence !== 'none'
    ? nextRemindAt(existing.remind_at, existing.recurrence, scope.tz)
    : null;

  const update = rollForward
    ? { status: 'active', remind_at: rollForward, snoozed_until: null, completed_at: now }
    : { status: 'completed', completed_at: now, snoozed_until: null };

  const { data, error } = await scope.db
    .from('family_reminders')
    .update(update)
    .eq('id', reminderId)
    .eq('family_id', scope.familyId)
    .select('*')
    .maybeSingle();
  if (error) {
    console.error('[service:reminders] complete failed', error);
    return fail(describeDbError(error, 'Could not complete that reminder.'), { code: SERVICE_CODES.db });
  }
  if (!data) return fail('That reminder could not be found.', { code: SERVICE_CODES.notFound });

  return ok(data);
}

/**
 * Remove a reminder.
 *
 * Family-scoped, where the module deleted on `id` alone and left tenancy to RLS.
 * Unlike the editor and the recurrence respawn — which cannot route through this
 * service until it can express migration 0100's columns — a delete needs nothing
 * the service does not already have.
 */
export async function deleteReminder(scope: ServiceScope, reminderId: string): Promise<ServiceResult<{ id: string; title: string }>> {
  // Only one its actor may be shown; any other id is unknown (./shown.ts).
  const shown = await requireShownReminder(scope, reminderId);
  if (!shown.ok) return shown;
  const refused = await refuseGuestWrite(scope);
  if (refused) return refused;

  const { data, error } = await scope.db
    .from('family_reminders')
    .delete()
    .eq('id', reminderId)
    .eq('family_id', scope.familyId)
    .select('id, title, image_url')
    .maybeSingle();
  if (error) {
    console.error('[service:reminders] delete failed', error);
    return fail(describeDbError(error, 'Could not remove that reminder.'), { code: SERVICE_CODES.db });
  }
  if (!data) return fail('That reminder could not be found.', { code: SERVICE_CODES.notFound });

  // Its photo goes with it, after the confirmed delete, unless another
  // reminder (a recurring one's next occurrence) still shows it: the
  // family-media bucket serves an object to anyone holding its URL, and this
  // one's URL was in every member's reads (lib/reminders/image.ts). Logged,
  // not raised: the reminder is gone either way.
  const removal = await releaseReminderImage(scope.db, scope.familyId, data.image_url);
  if (removal.error) console.error('[service:reminders] a deleted reminder\'s photo was kept', { reminderId: data.id }, removal.error);

  await recordActivitySafely(scope, { action: 'delete', agent: 'reminders', title: `Removed the reminder "${data.title}"`, href: '/dashboard/reminders' });
  return ok({ id: data.id, title: data.title });
}

/** Push a reminder out by `minutes` from now (not from its original time). */
export async function snoozeReminder(scope: ServiceScope, reminderId: string, minutes: number): Promise<ServiceResult<FamilyReminder>> {
  const mins = Math.round(minutes);
  if (!Number.isFinite(mins) || mins <= 0) return fail('Snooze needs a length in minutes.', { code: SERVICE_CODES.invalidInput });

  const admitted = await loadVisibleReminderForMutation(scope, reminderId);
  if (!admitted.ok) return admitted;
  const refused = await refuseGuestWrite(scope);
  if (refused) return refused;

  const until = new Date(scopeNow(scope).getTime() + mins * 60_000).toISOString();
  const { data, error } = await scope.db
    .from('family_reminders')
    .update({ status: 'snoozed', snoozed_until: until })
    .eq('id', reminderId)
    .eq('family_id', scope.familyId)
    .select('*')
    .maybeSingle();
  if (error) {
    console.error('[service:reminders] snooze failed', error);
    return fail(describeDbError(error, 'Could not snooze that reminder.'), { code: SERVICE_CODES.db });
  }
  if (!data) return fail('That reminder could not be found.', { code: SERVICE_CODES.notFound });

  await recordActivitySafely(scope, {
    agent: 'reminders',
    action: 'update',
    title: `Snoozed "${data.title}" for ${mins} minutes`,
    detail: until,
    href: '/dashboard/reminders',
    memberId: data.member_id,
    resourceId: data.id,
  });
  return ok(data);
}

/**
 * Reminders that should fire by `before` (default: now).
 *
 * Snoozed reminders are included once their snooze has elapsed — the whole
 * point of a snooze is that it comes back — which is why the two statuses are
 * queried and then filtered rather than asking only for 'active'.
 *
 * A zone-less `before` is a reading on the FAMILY's clock. The daily brief and
 * three other templates pass `localTime(today, 23, 59)`, and `Date.parse` read
 * that on the host's (UTC) clock: a Los Angeles brief's "today" ended at
 * 4:59pm, and a Sydney one ran into the next morning.
 */
export async function listDue(
  scope: ServiceScope,
  input: { before?: string | null; withinMinutes?: number; memberId?: string | null; limit?: number } = {},
): Promise<ServiceResult<FamilyReminder[]>> {
  const now = scopeNow(scope);
  const before = input.before ? resolveRemindAt(input.before, scope.tz) : null;
  const beforeMs = input.before
    ? (before ? Date.parse(before) : Number.NaN)
    : now.getTime() + (input.withinMinutes ?? 0) * 60_000;
  if (!Number.isFinite(beforeMs)) return fail('That horizon could not be understood.', { code: SERVICE_CODES.invalidInput });
  const beforeIso = new Date(beforeMs).toISOString();

  // A reminder an Autopilot card made is listed only to the card's readers
  // (lib/autopilot/reminder-cards.ts): asked "what's due?", a child the policy
  // does not name is not told an accepted insurance card's "Renew dental
  // insurance (Smile Co)", nor a guest a renewal's. The reader is the scope's
  // role and member; a system scope is no manager, so it is not told a
  // policy's. The key and the tag are minted with Web Crypto
  // (lib/autopilot/reminder-key.ts): the server's own mints live in
  // lib/services/autopilot, which imports this module.
  let malformed = false;
  let cardsUnread = false;
  const { data, error } = await readVisibleReminders(async (from, to) => {
    let query = scope.db
      .from('family_reminders')
      .select('*')
      .eq('family_id', scope.familyId)
      .in('status', ['active', 'snoozed'])
      .not('remind_at', 'is', null)
      .lte('remind_at', beforeIso)
      .order('remind_at', { ascending: true })
      .order('id')
      .range(from, to);
    if (input.memberId) query = query.eq('member_id', input.memberId);
    const page = await query;
    // A reply that is not a list is not a page of reminders, empty or otherwise.
    if (!page.error && page.data != null && !Array.isArray(page.data)) {
      malformed = true;
      return { data: null, error: null };
    }
    return page;
  }, {
    limit: Math.min(Math.max(input.limit ?? 100, 1), 500),
    viewer: { role: scope.role, memberId: scope.memberId },
    cards: reminderCardsReader(scope.db, scope.familyId, {
      keyOf: (cardId) => mintSuggestionReminderKey(scope.familyId, cardId),
      sourceTagOf: mintSuggestionSourceTag,
      onError: (cause) => {
        cardsUnread = true;
        console.error('[service:reminders] autopilot reminder cards read failed', cause);
      },
    }),
  });
  if (error) {
    console.error('[service:reminders] due read failed', error);
    return fail(describeDbError(error, 'Could not load your reminders.'), { code: SERVICE_CODES.db });
  }
  if (malformed) {
    return fail('Could not load your reminders.', { code: SERVICE_CODES.db });
  }
  // Unread, every card's reminder is hidden from a reader who is not a
  // manager, so the list would read as complete while missing the reminders
  // a card names them for. A failed read is a failed list, worth retrying.
  if (cardsUnread) {
    return fail('Could not load your reminders.', { code: SERVICE_CODES.db, retryable: true });
  }

  const due = (data ?? []).filter((row) => {
    if (row.status !== 'snoozed') return true;
    if (!row.snoozed_until) return true;
    const until = Date.parse(row.snoozed_until);
    return !Number.isFinite(until) || until <= beforeMs;
  });
  return ok(due);
}

/**
 * A reminder time as `createReminder` stores it: zone-less on the family's
 * clock, an offset kept as written; null when it cannot be read. For the
 * writers that set or move `remind_at` without creating through here — the
 * chat toolbox's add and snooze, and `reminders.snooze` — so a chat write and
 * the same write approved and replayed land on the same instant.
 */
export function reminderInstant(value: string, tz: string): string | null {
  return resolveRemindAt(value, tz);
}
