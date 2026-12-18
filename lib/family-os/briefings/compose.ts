// lib/family-os/briefings/compose.ts — spec §14's six briefings, from stored rows.
//
// "Briefings must be generated from verified stored data. Never invent calendar
// events or task statuses." Three mechanisms hold that, in this order:
//
//   1. INTAKE. A record with no `sourceId` or `sourceTable`, an unparseable
//      time, an end before its start, a task status the schema does not store,
//      or another family's id is dropped and counted in `rejected` — it is
//      never repaired into something plausible. A settled row (a reminder done,
//      a deadline closed, an approval no longer pending) is not news.
//   2. AUDIENCE. audience.ts `factsForRecipient` removes what this reader may
//      not be told, BEFORE any count is taken, so no count leaks a hidden row.
//   3. ITEMS. Every item is built from exactly one record (a conflict from
//      exactly two) and copies its `sourceTable`/`sourceId`. There is no
//      builder path that creates an item from a constant, and an empty input
//      is an empty briefing marked `isQuiet` — never filler.
//
// Pure and deterministic: `now` and the family's zone are parameters, and the
// same input yields the same briefing (items are ordered by time, then title,
// then id).
import { factsForRecipient, isManagerRole, sensitivityOf } from './audience';
import { addDays, dayKeyAt, dayKeyOfStored, daysBetween, isDayKey, isUsableTimeZone, parseInstant } from './time';
import {
  STORED_TASK_STATUSES,
  type BriefingItem, type BriefingMember, type BriefingRecipient, type BriefingSection, type BriefingSectionKey,
  type FamilyBriefing, type FamilyBriefingKind, type RejectedCounts, type SourceRef, type StoredApproval,
  type StoredDeadline, type StoredEvent, type StoredFacts, type StoredReminder, type StoredTask,
} from './types';

export type ComposeInput = {
  kind: FamilyBriefingKind;
  now: Date;
  /** The family's IANA zone (`families.timezone`). */
  timeZone: string;
  /** The family the rows were read for; a record naming another is dropped. */
  familyId?: string | null;
  familyName?: string | null;
  recipient: BriefingRecipient;
  members?: readonly BriefingMember[];
  /**
   * "Good morning, Smith family." vs "Good morning, Sarah." Defaults to the
   * family for a manager (when the family has a name) and to the person otherwise.
   */
  addressee?: 'family' | 'person';
  facts: StoredFacts;
  /** deadline_alerts: how many days ahead counts as upcoming (default 3). */
  deadlineHorizonDays?: number;
  /** conflict_warnings: how many days to scan, today included (default 7). */
  conflictHorizonDays?: number;
};

/** A conflict scan this size is a malformed input, not a family's week. */
const MAX_CONFLICT_PAIRS = 100_000;
const SOURCE_TABLE = /^[a-z][a-z0-9_]{0,62}$/;
const OPEN_STATUSES = new Set(['todo', 'in_progress']);
const DONE_STATUSES = new Set(['done', 'approved']);

// ── intake ──────────────────────────────────────────────────────────────────

function hasSource(r: { sourceId?: unknown; sourceTable?: unknown }): boolean {
  return typeof r.sourceId === 'string' && r.sourceId.trim().length > 0
    && typeof r.sourceTable === 'string' && SOURCE_TABLE.test(r.sourceTable);
}

function hasTitle(r: { title?: unknown }): boolean {
  return typeof r.title === 'string' && r.title.trim().length > 0;
}

function validEvent(e: StoredEvent): boolean {
  if (!hasTitle(e) || !Array.isArray(e.memberIds)) return false;
  const start = parseInstant(e.startsAt);
  if (e.allDay && e.date != null && !isDayKey(e.date)) return false;
  if (!start && !(e.allDay && isDayKey(e.date))) return false;
  if (e.endsAt != null) {
    const end = parseInstant(e.endsAt);
    if (!end || (start && end.getTime() < start.getTime())) return false;
  }
  return true;
}

function validTask(t: StoredTask): boolean {
  if (!hasTitle(t) || !Array.isArray(t.assigneeIds)) return false;
  if (!(STORED_TASK_STATUSES as readonly string[]).includes(t.status)) return false;
  if (t.dueAt != null && !isDayKey(t.dueAt) && !parseInstant(t.dueAt)) return false;
  if (t.completedAt != null && !parseInstant(t.completedAt)) return false;
  return true;
}

function validApproval(a: StoredApproval): boolean {
  if (!hasTitle(a) || !['task', 'money', 'request'].includes(a.subject)) return false;
  if (a.expiresAt != null && !parseInstant(a.expiresAt)) return false;
  return typeof a.status === 'string';
}

function validReminder(r: StoredReminder): boolean {
  return hasTitle(r) && Array.isArray(r.memberIds) && !!parseInstant(r.remindAt);
}

function validDeadline(d: StoredDeadline): boolean {
  return hasTitle(d) && Array.isArray(d.memberIds) && (isDayKey(d.dueAt) || !!parseInstant(d.dueAt));
}

/** Keep only records a briefing may be built from, counting the rest. */
export function intake(facts: StoredFacts, familyId: string | null | undefined): { facts: Required<StoredFacts>; rejected: RejectedCounts } {
  const rejected: RejectedCounts = { unsourced: 0, invalid: 0, otherFamily: 0, closed: 0 };
  function take<T extends { sourceId?: unknown; sourceTable?: unknown; familyId?: string | null }>(
    rows: readonly T[] | undefined, valid: (r: T) => boolean, closed: (r: T) => boolean,
    occurrence: (r: T) => string = () => '',
  ): T[] {
    const out: T[] = [];
    const seen = new Set<string>();
    for (const r of rows ?? []) {
      if (!r || !hasSource(r)) { rejected.unsourced += 1; continue; }
      if (familyId && r.familyId && r.familyId !== familyId) { rejected.otherFamily += 1; continue; }
      if (!valid(r)) { rejected.invalid += 1; continue; }
      if (closed(r)) { rejected.closed += 1; continue; }
      // The same row read twice (two pages, two queries) is one fact. A
      // repeating calendar row is one row with many occurrences: each start is
      // its own fact, still traced to that one row.
      const key = `${String(r.sourceTable)}:${String(r.sourceId)}:${occurrence(r)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(r);
    }
    return out;
  }
  return {
    facts: {
      events: take(facts.events, validEvent, () => false, (e) => String(e.startsAt)),
      tasks: take(facts.tasks, validTask, () => false),
      approvals: take(facts.approvals, validApproval, (a) => a.status !== 'pending'),
      reminders: take(facts.reminders, validReminder, (r) => r.isDone === true),
      deadlines: take(facts.deadlines, validDeadline, (d) => d.isClosed === true),
    },
    rejected,
  };
}

// ── items ───────────────────────────────────────────────────────────────────

type Ctx = { now: Date; tz: string; today: string };

function ref(r: { sourceTable: string; sourceId: string }): SourceRef {
  return { sourceTable: r.sourceTable, sourceId: r.sourceId };
}

/** The family-local day an event starts on. */
function eventStartDay(e: StoredEvent, tz: string): string {
  if (e.allDay && isDayKey(e.date)) return e.date;
  return dayKeyAt(parseInstant(e.startsAt) as Date, tz);
}

/** The family-local day an event ends on (its last occupied instant). */
function eventEndDay(e: StoredEvent, tz: string): string {
  if (e.allDay && isDayKey(e.date)) return e.date;
  const start = parseInstant(e.startsAt) as Date;
  const end = e.endsAt ? parseInstant(e.endsAt) : null;
  if (!end || end.getTime() <= start.getTime()) return dayKeyAt(start, tz);
  return dayKeyAt(new Date(end.getTime() - 1), tz);
}

/** Whether the event occupies any part of the family-local `day`. */
function eventOnDay(e: StoredEvent, day: string, tz: string): boolean {
  return eventStartDay(e, tz) <= day && eventEndDay(e, tz) >= day;
}

function eventItem(e: StoredEvent, ctx: Ctx): BriefingItem {
  const dayKey = eventStartDay(e, ctx.tz);
  return {
    ...ref(e),
    kind: 'event',
    title: e.title.trim(),
    memberIds: [...e.memberIds],
    at: e.allDay && isDayKey(e.date) ? e.date : e.startsAt,
    endsAt: e.endsAt ?? null,
    allDay: !!e.allDay,
    dayKey,
    daysUntil: daysBetween(ctx.today, dayKey),
    category: e.category ?? null,
    sensitivity: sensitivityOf(e),
  };
}

function dueDay(value: string, tz: string): string {
  return dayKeyOfStored(value, tz) as string;
}

function isOverdue(value: string, ctx: Ctx): boolean {
  if (isDayKey(value)) return value < ctx.today;
  return (parseInstant(value) as Date).getTime() < ctx.now.getTime();
}

function taskItem(t: StoredTask, ctx: Ctx): BriefingItem {
  const dayKey = t.dueAt ? dueDay(t.dueAt, ctx.tz) : null;
  return {
    ...ref(t),
    kind: 'task',
    title: t.title.trim(),
    memberIds: [...t.assigneeIds],
    at: t.dueAt ?? null,
    dayKey,
    daysUntil: dayKey ? daysBetween(ctx.today, dayKey) : null,
    status: t.status,
    overdue: !!t.dueAt && OPEN_STATUSES.has(t.status) && isOverdue(t.dueAt, ctx),
    sensitivity: sensitivityOf(t),
  };
}

function approvalItem(a: StoredApproval, ctx: Ctx): BriefingItem {
  const at = a.requestedAt && parseInstant(a.requestedAt) ? a.requestedAt : null;
  return {
    ...ref(a),
    kind: 'approval',
    title: a.title.trim(),
    memberIds: [...(a.memberIds ?? [])],
    at,
    dayKey: at ? dayKeyAt(parseInstant(at) as Date, ctx.tz) : null,
    subject: a.subject,
    sensitivity: a.subject === 'money' ? 'finance' : sensitivityOf(a),
  };
}

function reminderItem(r: StoredReminder, ctx: Ctx): BriefingItem {
  const dayKey = dayKeyAt(parseInstant(r.remindAt) as Date, ctx.tz);
  return {
    ...ref(r),
    kind: 'reminder',
    title: r.title.trim(),
    memberIds: [...r.memberIds],
    at: r.remindAt,
    dayKey,
    daysUntil: daysBetween(ctx.today, dayKey),
    important: !!r.important,
    overdue: dayKey < ctx.today,
    sensitivity: sensitivityOf(r),
  };
}

function deadlineItem(d: StoredDeadline, ctx: Ctx): BriefingItem {
  const dayKey = dueDay(d.dueAt, ctx.tz);
  return {
    ...ref(d),
    kind: 'deadline',
    title: d.title.trim(),
    memberIds: [...d.memberIds],
    at: d.dueAt,
    dayKey,
    daysUntil: daysBetween(ctx.today, dayKey),
    overdue: isOverdue(d.dueAt, ctx),
    sensitivity: sensitivityOf(d),
  };
}

function sortKey(i: BriefingItem): string {
  // All-day rows lead their day; then by instant; title and id make it total.
  const day = i.dayKey ?? '9999-99-99';
  const t = i.allDay || !i.at || isDayKey(i.at) ? '' : new Date(Date.parse(i.at)).toISOString();
  return `${day}|${i.allDay ? 0 : 1}|${t}|${i.title}|${i.sourceTable}|${i.sourceId}`;
}

function sorted(items: BriefingItem[]): BriefingItem[] {
  return items.sort((a, b) => (sortKey(a) < sortKey(b) ? -1 : sortKey(a) > sortKey(b) ? 1 : 0));
}

// ── conflicts ───────────────────────────────────────────────────────────────

/**
 * Overlapping timed events, from the events given and nothing else: the
 * lib/onboarding/first-brief.ts rule — only positive, opaque, timed intervals
 * clash; an all-day row, a free annotation or an event with no end never does.
 * Each conflict names both rows, the overlap, and the members in both.
 */
export function detectConflicts(events: readonly StoredEvent[], ctx: Ctx, fromDay: string, toDay: string): BriefingItem[] {
  const spans = events
    .filter((e) => !e.allDay && e.transparency !== 'transparent' && e.endsAt)
    .map((e) => ({ e, start: Date.parse(e.startsAt), end: Date.parse(e.endsAt as string) }))
    .filter((s) => Number.isFinite(s.start) && Number.isFinite(s.end) && s.start < s.end)
    .filter((s) => {
      const day = dayKeyAt(new Date(s.start), ctx.tz);
      return day >= fromDay && day <= toDay;
    })
    .sort((a, b) => a.start - b.start || a.e.sourceId.localeCompare(b.e.sourceId));
  const out: BriefingItem[] = [];
  let work = 0;
  for (let i = 0; i < spans.length; i++) {
    for (let j = i + 1; j < spans.length; j++) {
      const a = spans[i], b = spans[j];
      if (b.start >= a.end) break;
      if (++work > MAX_CONFLICT_PAIRS) throw new Error('Conflict scan bound exhausted');
      const overlapStart = Math.max(a.start, b.start);
      const overlapEnd = Math.min(a.end, b.end);
      if (overlapStart >= overlapEnd) continue;
      const shared = a.e.memberIds.filter((id) => b.e.memberIds.includes(id));
      const day = dayKeyAt(new Date(overlapStart), ctx.tz);
      out.push({
        ...ref(a.e),
        kind: 'conflict',
        title: a.e.title.trim(),
        memberIds: [...new Set([...a.e.memberIds, ...b.e.memberIds])],
        at: new Date(overlapStart).toISOString(),
        endsAt: new Date(overlapEnd).toISOString(),
        dayKey: day,
        daysUntil: daysBetween(ctx.today, day),
        related: [ref(b.e)],
        relatedTitles: [b.e.title.trim()],
        overlapStart: new Date(overlapStart).toISOString(),
        overlapEnd: new Date(overlapEnd).toISOString(),
        sharedMemberIds: shared,
      });
    }
  }
  return out;
}

// ── builders ────────────────────────────────────────────────────────────────

type Built = { sections: BriefingSection[]; counts: Record<string, number>; needsAttention: boolean };
type Facts = Required<StoredFacts>;

function section(key: BriefingSectionKey, items: BriefingItem[], dayKey?: string): BriefingSection {
  return dayKey ? { key, dayKey, items: sorted(items) } : { key, items: sorted(items) };
}

function openTasksDueBy(facts: Facts, ctx: Ctx, lastDay: string): BriefingItem[] {
  return facts.tasks
    .filter((t) => OPEN_STATUSES.has(t.status) && t.dueAt && dueDay(t.dueAt, ctx.tz) <= lastDay)
    .map((t) => taskItem(t, ctx));
}

function morning(f: Facts, ctx: Ctx): Built {
  const today = f.events.filter((e) => eventOnDay(e, ctx.today, ctx.tz)).map((e) => eventItem(e, ctx));
  const appointments = today.filter((i) => i.sensitivity === 'health' || i.category === 'appointment');
  const conflicts = detectConflicts(f.events, ctx, ctx.today, ctx.today);
  const reminders = f.reminders.map((r) => reminderItem(r, ctx)).filter((i) => (i.dayKey as string) <= ctx.today);
  const approvals = f.approvals.map((a) => approvalItem(a, ctx));
  const tasks = openTasksDueBy(f, ctx, ctx.today);
  const deadlines = f.deadlines.map((d) => deadlineItem(d, ctx)).filter((i) => (i.dayKey as string) <= ctx.today);
  const importantReminders = reminders.filter((r) => r.important).length;
  const overdueTasks = tasks.filter((t) => t.overdue).length;
  return {
    sections: [
      section('today', today), section('appointments', appointments), section('conflicts', conflicts),
      section('reminders', reminders), section('tasks_open', tasks), section('deadlines', deadlines),
      section('approvals', approvals),
    ],
    counts: {
      events: today.length, appointments: appointments.length, conflicts: conflicts.length,
      reminders: reminders.length, importantReminders, approvals: approvals.length,
      tasksDue: tasks.length, overdueTasks, deadlines: deadlines.length,
      approvalsTasks: approvals.filter((a) => a.subject === 'task').length,
    },
    needsAttention: conflicts.length > 0 || approvals.length > 0 || importantReminders > 0
      || overdueTasks > 0 || deadlines.length > 0,
  };
}

function evening(f: Facts, ctx: Ctx): Built {
  const tomorrowKey = addDays(ctx.today, 1);
  const done = f.tasks
    .filter((t) => DONE_STATUSES.has(t.status) && t.completedAt && dayKeyAt(parseInstant(t.completedAt) as Date, ctx.tz) === ctx.today)
    .map((t) => taskItem(t, ctx));
  const open = openTasksDueBy(f, ctx, ctx.today);
  const tomorrow = f.events.filter((e) => eventOnDay(e, tomorrowKey, ctx.tz)).map((e) => eventItem(e, ctx));
  const conflicts = detectConflicts(f.events, ctx, tomorrowKey, tomorrowKey);
  const reminders = f.reminders.map((r) => reminderItem(r, ctx)).filter((i) => i.dayKey === tomorrowKey);
  const approvals = f.approvals.map((a) => approvalItem(a, ctx));
  return {
    sections: [
      section('tasks_done', done), section('tasks_open', open), section('tomorrow', tomorrow),
      section('conflicts', conflicts), section('reminders', reminders), section('approvals', approvals),
    ],
    counts: {
      tasksDone: done.length, tasksOpen: open.length, tomorrowEvents: tomorrow.length, conflicts: conflicts.length,
      remindersTomorrow: reminders.length, approvals: approvals.length,
      approvalsTasks: approvals.filter((a) => a.subject === 'task').length,
    },
    needsAttention: open.length > 0 || approvals.length > 0 || conflicts.length > 0,
  };
}

function weeklyPlan(f: Facts, ctx: Ctx): Built {
  const lastDay = addDays(ctx.today, 6);
  const sections: BriefingSection[] = [];
  let planned = 0;
  for (let n = 0; n < 7; n++) {
    const day = addDays(ctx.today, n);
    const items: BriefingItem[] = [
      ...f.events.filter((e) => eventOnDay(e, day, ctx.tz)).map((e) => ({ ...eventItem(e, ctx), dayKey: day, daysUntil: n })),
      ...f.tasks.filter((t) => OPEN_STATUSES.has(t.status) && t.dueAt && dueDay(t.dueAt, ctx.tz) === day).map((t) => taskItem(t, ctx)),
      ...f.deadlines.filter((d) => dueDay(d.dueAt, ctx.tz) === day).map((d) => deadlineItem(d, ctx)),
      ...f.reminders.filter((r) => dayKeyAt(parseInstant(r.remindAt) as Date, ctx.tz) === day).map((r) => reminderItem(r, ctx)),
    ];
    planned += items.length;
    sections.push(section(`day:${day}`, items, day));
  }
  const overdueTasks = f.tasks.filter((t) => OPEN_STATUSES.has(t.status) && t.dueAt && dueDay(t.dueAt, ctx.tz) < ctx.today).map((t) => taskItem(t, ctx));
  const overdueDeadlines = f.deadlines.filter((d) => dueDay(d.dueAt, ctx.tz) < ctx.today).map((d) => deadlineItem(d, ctx));
  const conflicts = detectConflicts(f.events, ctx, ctx.today, lastDay);
  const approvals = f.approvals.map((a) => approvalItem(a, ctx));
  sections.push(section('tasks_open', overdueTasks), section('deadlines', overdueDeadlines), section('conflicts', conflicts), section('approvals', approvals));
  return {
    sections,
    counts: {
      planned, events: sections.slice(0, 7).reduce((n, s) => n + s.items.filter((i) => i.kind === 'event').length, 0),
      overdueTasks: overdueTasks.length, overdueDeadlines: overdueDeadlines.length, conflicts: conflicts.length,
      approvals: approvals.length,
    },
    needsAttention: overdueTasks.length > 0 || overdueDeadlines.length > 0 || conflicts.length > 0 || approvals.length > 0,
  };
}

function deadlineAlerts(f: Facts, ctx: Ctx, horizonDays: number): Built {
  const lastDay = addDays(ctx.today, horizonDays);
  const items = [
    ...f.deadlines.filter((d) => dueDay(d.dueAt, ctx.tz) <= lastDay).map((d) => deadlineItem(d, ctx)),
    ...openTasksDueBy(f, ctx, lastDay),
  ];
  const overdue = items.filter((i) => i.overdue).length;
  return {
    sections: [section('deadlines', items)],
    counts: { deadlines: items.length, overdue, dueToday: items.filter((i) => i.dayKey === ctx.today && !i.overdue).length },
    needsAttention: items.length > 0,
  };
}

function taskFollowups(f: Facts, ctx: Ctx): Built {
  const open = openTasksDueBy(f, ctx, ctx.today);
  const review = f.tasks.filter((t) => t.status === 'submitted').map((t) => taskItem(t, ctx));
  const redo = f.tasks.filter((t) => t.status === 'rejected').map((t) => taskItem(t, ctx));
  return {
    sections: [section('tasks_open', open), section('tasks_review', review), section('tasks_redo', redo)],
    counts: { open: open.length, overdue: open.filter((t) => t.overdue).length, review: review.length, redo: redo.length },
    needsAttention: open.length + review.length + redo.length > 0,
  };
}

function conflictWarnings(f: Facts, ctx: Ctx, horizonDays: number): Built {
  const conflicts = detectConflicts(f.events, ctx, ctx.today, addDays(ctx.today, Math.max(0, horizonDays - 1)));
  return {
    sections: [section('conflicts', conflicts)],
    counts: { conflicts: conflicts.length },
    needsAttention: conflicts.length > 0,
  };
}

function wholeDays(n: number | undefined, fallback: number, max: number): number {
  return typeof n === 'number' && Number.isInteger(n) && n >= 0 ? Math.min(n, max) : fallback;
}

/** Compose one briefing for one recipient from one family's stored rows. */
export function composeBriefing(input: ComposeInput): FamilyBriefing {
  if (!isUsableTimeZone(input.timeZone)) throw new Error('A briefing needs the family\'s time zone');
  if (!(input.now instanceof Date) || !Number.isFinite(input.now.getTime())) throw new Error('A briefing needs a valid now');
  const ctx: Ctx = { now: input.now, tz: input.timeZone, today: dayKeyAt(input.now, input.timeZone) };

  const { facts: clean, rejected } = intake(input.facts, input.familyId);
  const { facts, withheld } = factsForRecipient(input.recipient, clean, input.now);

  let built: Built;
  switch (input.kind) {
    case 'morning': built = morning(facts, ctx); break;
    case 'evening': built = evening(facts, ctx); break;
    case 'weekly_plan': built = weeklyPlan(facts, ctx); break;
    case 'deadline_alerts': built = deadlineAlerts(facts, ctx, wholeDays(input.deadlineHorizonDays, 3, 60)); break;
    case 'task_followups': built = taskFollowups(facts, ctx); break;
    case 'conflict_warnings': built = conflictWarnings(facts, ctx, wholeDays(input.conflictHorizonDays, 7, 60)); break;
    default: throw new Error('Unknown briefing kind');
  }

  // Names only for the people the briefing mentions, from the roster — a
  // member id the roster does not hold is never given a name.
  const roster = new Map((input.members ?? []).filter((m) => m && typeof m.name === 'string' && m.name.trim()).map((m) => [m.id, m.name.trim()]));
  const names: Record<string, string> = {};
  for (const s of built.sections) for (const i of s.items) for (const id of [...i.memberIds, ...(i.sharedMemberIds ?? [])]) {
    const name = roster.get(id);
    if (name) names[id] = name;
  }
  const recipientName = roster.get(input.recipient.memberId) ?? null;
  if (recipientName) names[input.recipient.memberId] = recipientName;
  const familyName = typeof input.familyName === 'string' && input.familyName.trim() ? input.familyName.trim() : null;
  // A manager's briefing is the household's, so it greets the family; anyone
  // else's is filtered to what THEY may see, so it greets them by name.
  const addressee = input.addressee
    ?? (familyName && (isManagerRole(input.recipient.role) || !recipientName) ? 'family' : 'person');

  const total = built.sections.reduce((n, s) => n + s.items.length, 0);
  return {
    kind: input.kind,
    recipient: { memberId: input.recipient.memberId, role: String(input.recipient.role) },
    addressee,
    familyName,
    recipientName,
    timeZone: input.timeZone,
    asOfDate: ctx.today,
    generatedAt: input.now.toISOString(),
    sections: built.sections,
    counts: built.counts,
    needsAttention: built.needsAttention,
    isQuiet: total === 0,
    withheld,
    rejected,
    names,
  };
}

/** Every source a briefing cites — what a caller can re-read to verify it. */
export function briefingSources(b: FamilyBriefing): SourceRef[] {
  const out = new Map<string, SourceRef>();
  for (const s of b.sections) for (const i of s.items) {
    for (const r of [ref(i), ...(i.related ?? [])]) out.set(`${r.sourceTable}:${r.sourceId}`, ref(r));
  }
  return [...out.values()];
}
