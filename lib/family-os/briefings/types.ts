// lib/family-os/briefings/types.ts — the shapes of spec §14, "Daily family
// intelligence".
//
// Everything a briefing says is made from STORED rows. The input types below
// are what a caller hands over after reading the tables: each record keeps the
// table it came from (`sourceTable`) and its primary key (`sourceId`), and the
// output items carry both back out. A briefing item that cannot name the row
// it came from does not exist — compose.ts drops any record without one rather
// than describe it — so "Emma has an appointment at 3:30 PM" is always
// traceable to one `appointments` / `calendar_events` row, and never to a
// model's or a template's idea of what a family's day usually holds.
//
// Pure, type-only. No runtime import, so the module can be exercised outside
// the app (the briefing tests import it through `@/`; a plain Node harness can
// import it by path).
import type { MemberRole } from '@/lib/constants/roles';

/** Every briefing kind §14 names. */
export type FamilyBriefingKind =
  | 'morning'
  | 'evening'
  | 'weekly_plan'
  | 'deadline_alerts'
  | 'task_followups'
  | 'conflict_warnings';

export const FAMILY_BRIEFING_KINDS: readonly FamilyBriefingKind[] = [
  'morning', 'evening', 'weekly_plan', 'deadline_alerts', 'task_followups', 'conflict_warnings',
];

/**
 * Who the briefing is for. `guardianOf` is an EXPLICIT grant the caller read
 * from a stored row (e.g. a caregiver a parent named for one child); nothing in
 * the schema populates it today, so it defaults to none and the health rule
 * reduces to the existing "managers and the person it is about" rule. A parent
 * or adult does not need it: managers already read every non-private item.
 */
export type BriefingRecipient = {
  memberId: string;
  role: MemberRole | string;
  guardianOf?: readonly string[];
};

/** What makes a detail sensitive beyond "it belongs to someone". */
export type Sensitivity = 'none' | 'health' | 'finance';

/**
 * Who a reminder (or any record copied from an Autopilot card) is for — the
 * same three audiences lib/autopilot/audience.ts `suggestionAudience` decides.
 */
export type RecordAudience = 'everyone' | 'not-guests' | 'policy-readers';

/** Fields every stored record carries into a briefing. */
export type StoredRecordBase = {
  /** Primary key of the stored row. */
  sourceId: string;
  /** The table it was read from, e.g. `calendar_events`, `appointments`, `reminders`. */
  sourceTable: string;
  /** When present, it must equal the briefing's family or the record is dropped. */
  familyId?: string | null;
  title: string;
  /** The member who owns the row (its creator / author), if recorded. */
  ownerId?: string | null;
  /** Owner-only (0364/0416's `is_private`: not a parent's window either). */
  isPrivate?: boolean;
  /** Explicit sensitivity; when omitted it is derived from the table and category. */
  sensitivity?: Sensitivity;
};

/** A calendar row: calendar_events, appointments, school_events, sports_events. */
export type StoredEvent = StoredRecordBase & {
  /** ISO instant. For an all-day row, any instant on the day; `date` wins. */
  startsAt: string;
  endsAt?: string | null;
  allDay?: boolean;
  /** Civil `YYYY-MM-DD` of an all-day row, read from the row (never derived from UTC). */
  date?: string | null;
  /** `calendar_events.category` (EventCategory) where the table has one. */
  category?: string | null;
  /** The members the event is for (assignee_id / member_id / attendees). Empty = the family's. */
  memberIds: readonly string[];
  /** Free-time annotations neither count as busy nor clash (lib/onboarding/first-brief). */
  transparency?: 'opaque' | 'transparent';
};

/** The task statuses the schema stores (lib/database.types TaskStatus). Nothing else is accepted. */
export type StoredTaskStatus = 'todo' | 'in_progress' | 'submitted' | 'done' | 'approved' | 'rejected';
export const STORED_TASK_STATUSES: readonly StoredTaskStatus[] = ['todo', 'in_progress', 'submitted', 'done', 'approved', 'rejected'];

/** A to-do / chore assignment. */
export type StoredTask = StoredRecordBase & {
  status: StoredTaskStatus;
  /** Who it is assigned to. Empty = the family's. */
  assigneeIds: readonly string[];
  /** ISO instant it is due, if it has one. */
  dueAt?: string | null;
  /** ISO instant it was completed, when the row records one. */
  completedAt?: string | null;
};

/** A pending decision: approval_requests, parent_approvals, a submitted chore. */
export type StoredApproval = StoredRecordBase & {
  /** Only `pending` is a decision; any other value is dropped, never shown as waiting. */
  status: string;
  /** What is being approved — words only, never a status. */
  subject: 'task' | 'money' | 'request';
  /**
   * Who may decide: `managers` (parent | adult — lib/services/approvals
   * `openForDecision`), or `parents` when the row's threshold counts only
   * parents (`Threshold.parentsOnly`).
   */
  deciders?: 'managers' | 'parents';
  /** Members who already voted on it; it is not waiting on them any more. */
  votedMemberIds?: readonly string[];
  /** The members it is about (a child's chore, a requester). */
  memberIds?: readonly string[];
  expiresAt?: string | null;
  requestedAt?: string | null;
};

/** A reminder row (`reminders` / `family_reminders`). */
export type StoredReminder = StoredRecordBase & {
  remindAt: string;
  /** `reminders.member_id` — whom it is for. Empty = the family's. */
  memberIds: readonly string[];
  important?: boolean;
  /** The card audience when the reminder was made from an Autopilot card. */
  audience?: RecordAudience;
  isDone?: boolean;
};

/** Something with a due date that is not a task: a bill, a document expiry, a form. */
export type StoredDeadline = StoredRecordBase & {
  /** ISO instant, or a civil `YYYY-MM-DD` for a date-only column. */
  dueAt: string;
  memberIds: readonly string[];
  /** A row that is already settled (paid, filed) is not a deadline. */
  isClosed?: boolean;
};

/** Everything one briefing may draw from — already read for ONE family. */
export type StoredFacts = {
  events?: readonly StoredEvent[];
  tasks?: readonly StoredTask[];
  approvals?: readonly StoredApproval[];
  reminders?: readonly StoredReminder[];
  deadlines?: readonly StoredDeadline[];
};

/** The roster, for names. A member not on it is never named. */
export type BriefingMember = { id: string; name: string; role?: string | null };

/** Where an item came from. Every item has at least one. */
export type SourceRef = { sourceTable: string; sourceId: string };

export type BriefingItemKind = 'event' | 'task' | 'approval' | 'reminder' | 'deadline' | 'conflict';

/** One line of a briefing, traceable to the stored row(s) behind it. */
export type BriefingItem = SourceRef & {
  kind: BriefingItemKind;
  title: string;
  /** Members it concerns. */
  memberIds: readonly string[];
  /** ISO instant the item happens / is due, where it has one. */
  at?: string | null;
  endsAt?: string | null;
  allDay?: boolean;
  /** The family-local day `at` falls on. */
  dayKey?: string | null;
  category?: string | null;
  sensitivity?: Sensitivity;
  /** Task status exactly as stored. */
  status?: StoredTaskStatus;
  important?: boolean;
  overdue?: boolean;
  /** Whole family-local days from today to `dayKey` (negative = past). */
  daysUntil?: number | null;
  /** For an approval: what is being approved. */
  subject?: StoredApproval['subject'];
  /** For a conflict: the other row(s) involved, and the overlap. */
  related?: readonly SourceRef[];
  relatedTitles?: readonly string[];
  overlapStart?: string;
  overlapEnd?: string;
  /** For a conflict: members who are in both events. */
  sharedMemberIds?: readonly string[];
};

export type BriefingSectionKey =
  | 'today'
  | 'tomorrow'
  | 'appointments'
  | 'reminders'
  | 'approvals'
  | 'tasks_open'
  | 'tasks_done'
  | 'tasks_review'
  | 'tasks_redo'
  | 'deadlines'
  | 'conflicts'
  | `day:${string}`;

export type BriefingSection = { key: BriefingSectionKey; dayKey?: string; items: BriefingItem[] };

/** Records left out and why — for audit and tests, never rendered to the recipient. */
export type WithheldCounts = {
  private: number;
  health: number;
  finance: number;
  notTheirs: number;
  guestHidden: number;
  notDecider: number;
  audience: number;
};

/** Records that could not be used at all: no id, bad time, unknown status, wrong family. */
export type RejectedCounts = { unsourced: number; invalid: number; otherFamily: number; closed: number };

export type FamilyBriefing = {
  kind: FamilyBriefingKind;
  recipient: { memberId: string; role: string };
  /** How the greeting addresses the reader. */
  addressee: 'family' | 'person';
  familyName: string | null;
  recipientName: string | null;
  timeZone: string;
  /** The family-local day the briefing is for. */
  asOfDate: string;
  generatedAt: string;
  sections: BriefingSection[];
  counts: Record<string, number>;
  /** True when something asks for a decision or action (drives the closing offer). */
  needsAttention: boolean;
  /** True when there is nothing at all to say. */
  isQuiet: boolean;
  withheld: WithheldCounts;
  rejected: RejectedCounts;
  /** Names for rendering, only for members the briefing mentions. */
  names: Record<string, string>;
};
