// lib/family-os/briefings/server.ts — one person's briefing, read from the
// family's own rows (spec §14).
//
// It reads through the caller's client, so row-level security still decides
// what this person can see, and it filters `family_id` itself as every service
// does (lib/services/types.ts). Then audience.ts applies the family rules a
// second time. If any table can't be read, there is no briefing: a briefing
// that skipped the calendar would say "nothing today" and be wrong.
import 'server-only';
import type { ServiceScope } from '@/lib/services/types';
import { briefingCalendarBounds, calendarWindowFilter } from '@/lib/briefing/calendar-window';
import { expandForFamily } from '@/lib/calendar/recurrence';
import { composeBriefing } from './compose';
import { renderWithRewrite, type BriefingRewriter } from './render';
import {
  BRIEFING_SELECTS, factsFromRows, type AppointmentRow, type ApprovalRequestRow, type BillRow, type BriefingRows,
  type CalendarEventRow, type ChoreAssignmentRow, type ParentApprovalRow, type ReminderRow, type TodoItemRow,
} from './rows';
import { addDays, dayKeyAt, isUsableTimeZone } from './time';
import type { FamilyBriefing, FamilyBriefingKind } from './types';
import { FAMILY_BRIEFING_KINDS } from './types';

/** Days ahead every briefing reads (today plus a week, so weekly plans and clash checks see the whole week). */
export const BRIEFING_DAYS_AHEAD = 8;
/** How far back an unfinished reminder or an unpaid bill still counts. */
export const BRIEFING_DAYS_BACK = 30;
/** How far back a finished task counts as "done" for the evening briefing. */
export const DONE_LOOKBACK_DAYS = 2;
/** Per-table ceiling. A family with more open rows than this gets the soonest ones. */
export const BRIEFING_ROW_LIMIT = 200;

export type BriefingReadFailure = { ok: false; error: string; unread: string[] };
export type BriefingResult = { ok: true; briefing: FamilyBriefing; text: string; rewritten: boolean } | BriefingReadFailure;

type Reply = { data: unknown; error: unknown };
type Read = { table: string; run: () => PromiseLike<Reply> };

/**
 * The few builder calls these reads use, typed loosely on purpose. Eleven
 * reads through the fully typed client, each widened to a promise, cost the
 * type checker far more than they are worth; rows.ts types every column the
 * briefing uses, and the in-memory tests run every one of these queries.
 */
interface BriefingQuery extends PromiseLike<Reply> {
  select(columns: string): BriefingQuery;
  eq(column: string, value: unknown): BriefingQuery;
  neq(column: string, value: unknown): BriefingQuery;
  in(column: string, values: readonly unknown[]): BriefingQuery;
  gte(column: string, value: unknown): BriefingQuery;
  lt(column: string, value: unknown): BriefingQuery;
  lte(column: string, value: unknown): BriefingQuery;
  or(filters: string): BriefingQuery;
  order(column: string, options?: { ascending?: boolean; nullsFirst?: boolean }): BriefingQuery;
  limit(count: number): BriefingQuery;
}
type BriefingDb = { from(table: keyof typeof BRIEFING_SELECTS): BriefingQuery };

const OPEN_TASK_STATUSES = ['todo', 'in_progress', 'submitted'] as const;
const FINISHED_TASK_STATUSES = ['done', 'approved'] as const;

/** Read one family's rows for a briefing as of `today` in `timeZone`. */
export async function readBriefingRows(
  client: ServiceScope['db'], familyId: string, today: string, timeZone: string,
): Promise<{ ok: true; rows: BriefingRows } | BriefingReadFailure> {
  const db = client as unknown as BriefingDb;
  const bounds = briefingCalendarBounds(today, timeZone, 0, BRIEFING_DAYS_AHEAD);
  const lastDay = addDays(today, BRIEFING_DAYS_AHEAD);
  const since = `${addDays(today, -BRIEFING_DAYS_BACK)}T00:00:00.000Z`;
  const doneSince = `${addDays(today, -DONE_LOOKBACK_DAYS)}T00:00:00.000Z`;

  const seriesEnd = bounds.timedTo > `${bounds.allDayToDay}T00:00:00.000Z` ? bounds.timedTo : `${bounds.allDayToDay}T00:00:00.000Z`;
  const reads: Read[] = [
    { table: 'calendar_events', run: () => db.from('calendar_events').select(BRIEFING_SELECTS.calendar_events)
      .eq('family_id', familyId).eq('recurrence', 'none').or(calendarWindowFilter(bounds))
      .order('starts_at').limit(BRIEFING_ROW_LIMIT) },
    // A repeating row starts before the window; expandForFamily places its occurrences.
    { table: 'calendar_events (repeating)', run: () => db.from('calendar_events').select(BRIEFING_SELECTS.calendar_events)
      .eq('family_id', familyId).neq('recurrence', 'none').lt('starts_at', seriesEnd)
      .or(`recurrence_until.is.null,recurrence_until.gte.${since}`).order('starts_at').limit(BRIEFING_ROW_LIMIT) },
    { table: 'appointments', run: () => db.from('appointments').select(BRIEFING_SELECTS.appointments)
      .eq('family_id', familyId).gte('starts_at', bounds.timedFrom).lt('starts_at', bounds.timedTo)
      .order('starts_at').limit(BRIEFING_ROW_LIMIT) },
    { table: 'reminders', run: () => db.from('reminders').select(BRIEFING_SELECTS.reminders)
      .eq('family_id', familyId).eq('is_done', false).gte('remind_at', since).lt('remind_at', bounds.timedTo)
      .order('remind_at').limit(BRIEFING_ROW_LIMIT) },
    { table: 'chore_assignments', run: () => db.from('chore_assignments').select(BRIEFING_SELECTS.chore_assignments)
      .eq('family_id', familyId).in('status', OPEN_TASK_STATUSES)
      .order('due_at', { ascending: true, nullsFirst: false }).limit(BRIEFING_ROW_LIMIT) },
    { table: 'chore_assignments (finished)', run: () => db.from('chore_assignments').select(BRIEFING_SELECTS.chore_assignments)
      .eq('family_id', familyId).in('status', FINISHED_TASK_STATUSES).gte('updated_at', doneSince).limit(BRIEFING_ROW_LIMIT) },
    { table: 'todo_items', run: () => db.from('todo_items').select(BRIEFING_SELECTS.todo_items)
      .eq('family_id', familyId).eq('is_done', false)
      .order('due_date', { ascending: true, nullsFirst: false }).limit(BRIEFING_ROW_LIMIT) },
    { table: 'todo_items (finished)', run: () => db.from('todo_items').select(BRIEFING_SELECTS.todo_items)
      .eq('family_id', familyId).eq('is_done', true).gte('completed_at', doneSince).limit(BRIEFING_ROW_LIMIT) },
    { table: 'approval_requests', run: () => db.from('approval_requests').select(BRIEFING_SELECTS.approval_requests)
      .eq('family_id', familyId).eq('status', 'pending').order('created_at').limit(BRIEFING_ROW_LIMIT) },
    { table: 'parent_approvals', run: () => db.from('parent_approvals').select(BRIEFING_SELECTS.parent_approvals)
      .eq('family_id', familyId).eq('status', 'pending').order('created_at').limit(BRIEFING_ROW_LIMIT) },
    { table: 'bills', run: () => db.from('bills').select(BRIEFING_SELECTS.bills)
      .eq('family_id', familyId).neq('status', 'paid').gte('due_date', since.slice(0, 10)).lte('due_date', lastDay)
      .order('due_date').limit(BRIEFING_ROW_LIMIT) },
  ];

  // Each read settles on its own, so one dropped connection is named, not thrown.
  const settled = await Promise.allSettled(reads.map((r) => Promise.resolve().then(r.run)));
  const unread: string[] = [];
  const data: unknown[][] = settled.map((s, i) => {
    if (s.status === 'rejected' || s.value.error || !Array.isArray(s.value.data)) {
      unread.push(reads[i].table);
      return [];
    }
    return s.value.data as unknown[];
  });
  if (unread.length) return { ok: false, error: 'Some of the family’s records could not be read, so no briefing was made.', unread };

  const [oneOff, series, appointments, reminders, choresOpen, choresDone, todosOpen, todosDone, requests, parentApprovals, bills] = data;
  const calendarEvents = expandForFamily(
    [...oneOff, ...series] as (CalendarEventRow & { recurrence: string; recurrence_until: string | null })[],
    today, lastDay, timeZone,
  );
  return {
    ok: true,
    rows: {
      calendarEvents,
      appointments: appointments as AppointmentRow[],
      reminders: reminders as ReminderRow[],
      choreAssignments: [...choresOpen, ...choresDone] as ChoreAssignmentRow[],
      todoItems: [...todosOpen, ...todosDone] as TodoItemRow[],
      approvalRequests: requests as ApprovalRequestRow[],
      parentApprovals: parentApprovals as ParentApprovalRow[],
      bills: bills as BillRow[],
    },
  };
}

export type BriefingOptions = { now?: Date; rewrite?: BriefingRewriter };

/** The briefing of `kind` for the person `scope` acts as, in their family's zone. */
export async function briefingForMember(scope: ServiceScope, kind: FamilyBriefingKind, opts: BriefingOptions = {}): Promise<BriefingResult> {
  if (!FAMILY_BRIEFING_KINDS.includes(kind)) return { ok: false, error: 'Unknown briefing kind.', unread: [] };
  if (!scope.memberId) return { ok: false, error: 'A briefing is for one family member.', unread: [] };
  const now = opts.now ?? new Date();

  const [familyRead, membersRead] = await Promise.allSettled([
    Promise.resolve().then(() => scope.db.from('families').select('id, name, timezone').eq('id', scope.familyId).maybeSingle()),
    Promise.resolve().then(() => scope.db.from('family_members').select('id, display_name, role').eq('family_id', scope.familyId).eq('is_active', true).limit(100)),
  ]);
  const unread = [
    ...(familyRead.status === 'rejected' || familyRead.value.error || !familyRead.value.data ? ['families'] : []),
    ...(membersRead.status === 'rejected' || membersRead.value.error ? ['family_members'] : []),
  ];
  if (unread.length || familyRead.status !== 'fulfilled' || membersRead.status !== 'fulfilled') {
    return { ok: false, error: 'The family could not be read, so no briefing was made.', unread };
  }
  const family = familyRead.value.data as { id: string; name: string | null; timezone: string | null };
  const timeZone = family.timezone && isUsableTimeZone(family.timezone) ? family.timezone : 'UTC';
  const roster = (membersRead.value.data ?? []) as { id: string; display_name: string; role: string }[];
  const me = roster.find((m) => m.id === scope.memberId);
  if (!me) return { ok: false, error: 'This member is not active in the family.', unread: [] };

  const today = dayKeyAt(now, timeZone);
  const read = await readBriefingRows(scope.db, scope.familyId, today, timeZone);
  if (!read.ok) return read;

  const briefing = composeBriefing({
    kind, now, timeZone, familyId: scope.familyId, familyName: family.name,
    recipient: { memberId: me.id, role: me.role },
    members: roster.map((m) => ({ id: m.id, name: m.display_name, role: m.role })),
    facts: factsFromRows(read.rows),
  });
  const verdict = await renderWithRewrite(briefing, opts.rewrite);
  return { ok: true, briefing, text: verdict.text, rewritten: verdict.used === 'rewrite' };
}
