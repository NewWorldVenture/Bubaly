// lib/family-os/briefings/rows.ts — stored rows in, briefing facts out.
//
// compose.ts only works from records that name the row they came from. This
// file is the one place that turns a table's own columns into those records,
// so a briefing line can always be traced back to a real `calendar_events`,
// `appointments`, `reminders`, `chore_assignments`, `todo_items`,
// `approval_requests`, `parent_approvals` or `bills` row. Nothing here makes
// anything up: a column the table doesn't have is left out, never guessed.
//
// Pure: no database, no server import. server.ts reads the rows and hands them here.
import { allDayDate } from '@/lib/calendar/day';
import type {
  StoredApproval, StoredDeadline, StoredEvent, StoredFacts, StoredReminder, StoredTask, StoredTaskStatus,
} from './types';
import { STORED_TASK_STATUSES } from './types';

export type CalendarEventRow = {
  id: string; family_id: string; title: string; category: string | null;
  starts_at: string; ends_at: string | null; all_day: boolean;
  assignee_id: string | null; created_by: string | null;
};

export type AppointmentRow = {
  id: string; family_id: string; member_id: string | null; title: string;
  starts_at: string; ends_at: string | null; created_by: string | null;
};

export type ReminderRow = {
  id: string; family_id: string; title: string; remind_at: string;
  is_done: boolean; member_id: string | null; created_by: string | null;
};

export type ChoreAssignmentRow = {
  id: string; family_id: string; member_id: string; status: string;
  due_at: string | null; approved_at: string | null; submitted_at: string | null;
  chores: { title: string | null } | null;
};

export type TodoItemRow = {
  id: string; family_id: string; title: string; assigned_to_id: string | null; created_by: string | null;
  is_done: boolean; due_date: string | null; completed_at: string | null;
};

export type ApprovalRequestRow = {
  id: string; family_id: string; title: string; status: string; amount_cents: number | null;
  requested_by_member_id: string | null; expires_at: string | null; created_at: string;
};

export type ParentApprovalRow = {
  id: string; family_id: string; kind: string; status: string; amount_cents: number | null;
  requested_by: string | null; note: string | null; created_at: string;
};

export type BillRow = { id: string; family_id: string; name: string; due_date: string; status: string; created_by: string | null };

/** Every table this file reads, with the columns it selects (server.ts uses these exact lists). */
export const BRIEFING_SELECTS = {
  calendar_events: 'id, family_id, title, category, starts_at, ends_at, all_day, recurrence, recurrence_until, assignee_id, created_by',
  appointments: 'id, family_id, member_id, title, starts_at, ends_at, created_by',
  reminders: 'id, family_id, title, remind_at, is_done, member_id, created_by',
  chore_assignments: 'id, family_id, member_id, status, due_at, approved_at, submitted_at, chores(title)',
  todo_items: 'id, family_id, title, assigned_to_id, created_by, is_done, due_date, completed_at',
  approval_requests: 'id, family_id, title, status, amount_cents, requested_by_member_id, expires_at, created_at',
  parent_approvals: 'id, family_id, kind, status, amount_cents, requested_by, note, created_at',
  bills: 'id, family_id, name, due_date, status, created_by',
} as const;

const only = (id: string | null | undefined): string[] => (id ? [id] : []);

/**
 * A calendar row. An all-day row is stored at UTC midnight of its own day, so
 * its date comes from lib/calendar/day.ts `allDayDate`, never from that
 * instant read in the family's zone.
 */
export function eventFromCalendarRow(r: CalendarEventRow): StoredEvent {
  return {
    sourceTable: 'calendar_events', sourceId: r.id, familyId: r.family_id, title: r.title,
    ownerId: r.created_by, startsAt: r.starts_at, endsAt: r.ends_at, allDay: r.all_day,
    date: r.all_day ? allDayDate(r.starts_at) || null : null, category: r.category, memberIds: only(r.assignee_id),
  };
}

/** An appointment: health detail by its table (audience.ts HEALTH_TABLES). */
export function eventFromAppointmentRow(r: AppointmentRow): StoredEvent {
  return {
    sourceTable: 'appointments', sourceId: r.id, familyId: r.family_id, title: r.title,
    ownerId: r.created_by, startsAt: r.starts_at, endsAt: r.ends_at, allDay: false, memberIds: only(r.member_id),
  };
}

export function reminderFromRow(r: ReminderRow): StoredReminder {
  return {
    sourceTable: 'reminders', sourceId: r.id, familyId: r.family_id, title: r.title,
    ownerId: r.created_by, remindAt: r.remind_at, memberIds: only(r.member_id), isDone: r.is_done,
  };
}

function storedStatus(value: string): StoredTaskStatus | null {
  return (STORED_TASK_STATUSES as readonly string[]).includes(value) ? value as StoredTaskStatus : null;
}

/** A chore assigned to one member. Its title is the chore's; with no chore title there is no line. */
export function taskFromChoreAssignmentRow(r: ChoreAssignmentRow): StoredTask | null {
  const status = storedStatus(r.status);
  const title = r.chores?.title?.trim();
  if (!status || !title) return null;
  return {
    sourceTable: 'chore_assignments', sourceId: r.id, familyId: r.family_id, title,
    ownerId: r.member_id, status, assigneeIds: [r.member_id], dueAt: r.due_at,
    completedAt: status === 'approved' ? r.approved_at : status === 'done' ? (r.approved_at ?? r.submitted_at) : null,
  };
}

/** A to-do list item. It only stores done or not done, so those are the two statuses it can have. */
export function taskFromTodoItemRow(r: TodoItemRow): StoredTask {
  return {
    sourceTable: 'todo_items', sourceId: r.id, familyId: r.family_id, title: r.title,
    ownerId: r.created_by, status: r.is_done ? 'done' : 'todo', assigneeIds: only(r.assigned_to_id),
    dueAt: r.due_date, completedAt: r.is_done ? r.completed_at : null,
  };
}

/** A pending request for the family's yes. One with an amount is a money decision. */
export function approvalFromRequestRow(r: ApprovalRequestRow): StoredApproval {
  const money = r.amount_cents != null;
  return {
    sourceTable: 'approval_requests', sourceId: r.id, familyId: r.family_id, title: r.title,
    ownerId: r.requested_by_member_id, status: r.status, subject: money ? 'money' : 'request',
    deciders: 'managers', memberIds: only(r.requested_by_member_id), expiresAt: r.expires_at, requestedAt: r.created_at,
    ...(money ? { sensitivity: 'finance' as const } : {}),
  };
}

/** A parent approval (a purchase, a payout). Finance by its table; its words are its own note or kind. */
export function approvalFromParentApprovalRow(r: ParentApprovalRow): StoredApproval {
  return {
    sourceTable: 'parent_approvals', sourceId: r.id, familyId: r.family_id,
    title: (r.note?.trim() || r.kind.replace(/_/g, ' ')).slice(0, 200),
    ownerId: r.requested_by, status: r.status, subject: r.amount_cents != null ? 'money' : 'request',
    deciders: 'managers', memberIds: only(r.requested_by), requestedAt: r.created_at,
  };
}

/** A bill's due date. A paid bill is closed and never shown as owed. */
export function deadlineFromBillRow(r: BillRow): StoredDeadline {
  return {
    sourceTable: 'bills', sourceId: r.id, familyId: r.family_id, title: r.name,
    ownerId: r.created_by, dueAt: r.due_date, memberIds: [], isClosed: r.status === 'paid',
  };
}

export type BriefingRows = {
  calendarEvents?: readonly CalendarEventRow[];
  appointments?: readonly AppointmentRow[];
  reminders?: readonly ReminderRow[];
  choreAssignments?: readonly ChoreAssignmentRow[];
  todoItems?: readonly TodoItemRow[];
  approvalRequests?: readonly ApprovalRequestRow[];
  parentApprovals?: readonly ParentApprovalRow[];
  bills?: readonly BillRow[];
};

/** All of one family's rows as briefing facts. compose.ts still checks every record. */
export function factsFromRows(rows: BriefingRows): StoredFacts {
  const tasks: StoredTask[] = [];
  for (const r of rows.choreAssignments ?? []) {
    const t = taskFromChoreAssignmentRow(r);
    if (t) tasks.push(t);
  }
  for (const r of rows.todoItems ?? []) tasks.push(taskFromTodoItemRow(r));
  return {
    events: [...(rows.calendarEvents ?? []).map(eventFromCalendarRow), ...(rows.appointments ?? []).map(eventFromAppointmentRow)],
    tasks,
    reminders: (rows.reminders ?? []).map(reminderFromRow),
    approvals: [...(rows.approvalRequests ?? []).map(approvalFromRequestRow), ...(rows.parentApprovals ?? []).map(approvalFromParentApprovalRow)],
    deadlines: (rows.bills ?? []).map(deadlineFromBillRow),
  };
}
