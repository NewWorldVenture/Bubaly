// Spec §14: a person's briefing is read from the family's own rows.
// (lib/family-os/briefings/rows.ts and server.ts)
//
// Pinned here:
//   - Each table's columns map to a fact that names its row; nothing is
//     guessed (a chore with no title, an unknown status: no line).
//   - A repeating event is one row with one fact per occurrence in the window.
//   - The server reads only this family's rows, and a teen's briefing leaves
//     out a parent's money decision and someone else's appointment.
//   - If any table can't be read, there is no briefing at all.
import { describe, expect, it } from 'vitest';
import {
  approvalFromParentApprovalRow, approvalFromRequestRow, composeBriefing, deadlineFromBillRow, eventFromAppointmentRow,
  eventFromCalendarRow, factsFromRows, intake, reminderFromRow, taskFromChoreAssignmentRow, taskFromTodoItemRow,
} from '@/lib/family-os/briefings';
import { briefingForMember, readBriefingRows } from '@/lib/family-os/briefings/server';
import { createInMemorySupabase } from './helpers/in-memory-supabase';
import type { ServiceScope } from '@/lib/services/types';

const TZ = 'America/New_York';
const FAM = 'fam-1';
const OTHER = 'fam-2';
// Friday 18 December 2026, 7:00 AM in New York.
const NOW = new Date('2026-12-18T12:00:00Z');

describe('stored rows become sourced facts', () => {
  it('maps a timed and an all-day calendar row, keeping the all-day civil date', () => {
    const timed = eventFromCalendarRow({ id: 'e1', family_id: FAM, title: 'Soccer', category: 'sports', starts_at: '2026-12-18T21:30:00Z', ends_at: '2026-12-18T23:00:00Z', all_day: false, assignee_id: 'm-emma', created_by: 'm-sarah' });
    expect(timed).toMatchObject({ sourceTable: 'calendar_events', sourceId: 'e1', familyId: FAM, memberIds: ['m-emma'], allDay: false, date: null });
    const allDay = eventFromCalendarRow({ id: 'e2', family_id: FAM, title: 'No school', category: 'school', starts_at: '2026-12-19T00:00:00Z', ends_at: null, all_day: true, assignee_id: null, created_by: null });
    expect(allDay.date).toBe('2026-12-19');
    expect(allDay.memberIds).toEqual([]);
  });

  it('marks an appointment as health by its table and a money request as finance', () => {
    expect(eventFromAppointmentRow({ id: 'a1', family_id: FAM, member_id: 'm-emma', title: 'Dentist', starts_at: '2026-12-18T20:30:00Z', ends_at: null, created_by: null }).sourceTable).toBe('appointments');
    expect(approvalFromRequestRow({ id: 'r1', family_id: FAM, title: 'New cleats', status: 'pending', amount_cents: 4500, requested_by_member_id: 'm-john', expires_at: null, created_at: '2026-12-17T00:00:00Z' }))
      .toMatchObject({ subject: 'money', sensitivity: 'finance', deciders: 'managers' });
    expect(approvalFromRequestRow({ id: 'r2', family_id: FAM, title: 'Sleepover', status: 'pending', amount_cents: null, requested_by_member_id: 'm-john', expires_at: null, created_at: '2026-12-17T00:00:00Z' }))
      .toMatchObject({ subject: 'request' });
    expect(approvalFromRequestRow({ id: 'r2', family_id: FAM, title: 'Sleepover', status: 'pending', amount_cents: null, requested_by_member_id: null, expires_at: null, created_at: '2026-12-17T00:00:00Z' }).sensitivity).toBeUndefined();
  });

  it('takes a parent approval’s words from its note, else its kind', () => {
    const base = { id: 'p1', family_id: FAM, status: 'pending', amount_cents: 1200, requested_by: 'm-john', created_at: '2026-12-17T00:00:00Z' };
    expect(approvalFromParentApprovalRow({ ...base, kind: 'store_purchase', note: 'Game skin' }).title).toBe('Game skin');
    expect(approvalFromParentApprovalRow({ ...base, kind: 'store_purchase', note: null }).title).toBe('store purchase');
  });

  it('drops a chore with no title or an unknown status instead of guessing', () => {
    const base = { id: 'c1', family_id: FAM, member_id: 'm-emma', due_at: null, approved_at: null, submitted_at: null };
    expect(taskFromChoreAssignmentRow({ ...base, status: 'todo', chores: null })).toBeNull();
    expect(taskFromChoreAssignmentRow({ ...base, status: 'todo', chores: { title: '  ' } })).toBeNull();
    expect(taskFromChoreAssignmentRow({ ...base, status: 'skipped', chores: { title: 'Dishes' } })).toBeNull();
    expect(taskFromChoreAssignmentRow({ ...base, status: 'approved', approved_at: '2026-12-17T20:00:00Z', chores: { title: 'Dishes' } }))
      .toMatchObject({ title: 'Dishes', status: 'approved', assigneeIds: ['m-emma'], completedAt: '2026-12-17T20:00:00Z' });
  });

  it('gives a to-do item only the two statuses its table stores', () => {
    const base = { id: 't1', family_id: FAM, title: 'Call plumber', assigned_to_id: null, created_by: 'm-sarah', due_date: '2026-12-19', completed_at: null };
    expect(taskFromTodoItemRow({ ...base, is_done: false }).status).toBe('todo');
    expect(taskFromTodoItemRow({ ...base, is_done: true, completed_at: '2026-12-18T01:00:00Z' })).toMatchObject({ status: 'done', completedAt: '2026-12-18T01:00:00Z' });
  });

  it('closes a paid bill and keeps a reminder’s done flag', () => {
    expect(deadlineFromBillRow({ id: 'b1', family_id: FAM, name: 'Water', due_date: '2026-12-20', status: 'paid', created_by: null }).isClosed).toBe(true);
    expect(deadlineFromBillRow({ id: 'b2', family_id: FAM, name: 'Power', due_date: '2026-12-20', status: 'upcoming', created_by: null }).isClosed).toBe(false);
    expect(reminderFromRow({ id: 'x1', family_id: FAM, title: 'Bring forms', remind_at: '2026-12-18T13:00:00Z', is_done: true, member_id: null, created_by: null }).isDone).toBe(true);
  });

  it('keeps each occurrence of one repeating row, and still one fact for a row read twice', () => {
    const row = { id: 'e9', family_id: FAM, title: 'Piano', category: 'other', ends_at: null, all_day: false, assignee_id: null, created_by: null };
    const facts = factsFromRows({ calendarEvents: [
      { ...row, starts_at: '2026-12-18T22:00:00Z' }, { ...row, starts_at: '2026-12-19T22:00:00Z' }, { ...row, starts_at: '2026-12-19T22:00:00Z' },
    ] });
    const { facts: kept } = intake(facts, FAM);
    expect(kept.events.map((e) => e.startsAt)).toEqual(['2026-12-18T22:00:00Z', '2026-12-19T22:00:00Z']);
    expect(new Set(kept.events.map((e) => e.sourceId))).toEqual(new Set(['e9']));
  });

  it('turns every briefing line back into a row it was given', () => {
    const facts = factsFromRows({
      calendarEvents: [{ id: 'e1', family_id: FAM, title: 'Soccer', category: 'sports', starts_at: '2026-12-18T21:30:00Z', ends_at: null, all_day: false, assignee_id: null, created_by: null }],
      todoItems: [{ id: 't1', family_id: FAM, title: 'Call plumber', assigned_to_id: null, created_by: null, is_done: false, due_date: '2026-12-18', completed_at: null }],
    });
    const b = composeBriefing({ kind: 'morning', now: NOW, timeZone: TZ, familyId: FAM, recipient: { memberId: 'm-sarah', role: 'parent' }, facts });
    const ids = b.sections.flatMap((s) => s.items.map((i) => `${i.sourceTable}:${i.sourceId}`));
    expect(ids).toEqual(expect.arrayContaining(['calendar_events:e1', 'todo_items:t1']));
    for (const id of ids) expect(['calendar_events:e1', 'todo_items:t1']).toContain(id);
  });
});

function household() {
  const db = createInMemorySupabase();
  db.seed('families', [{ id: FAM, name: 'Smith', timezone: TZ }, { id: OTHER, name: 'Jones', timezone: TZ }]);
  db.seed('family_members', [
    { id: 'm-sarah', family_id: FAM, display_name: 'Sarah', role: 'parent', is_active: true },
    { id: 'm-john', family_id: FAM, display_name: 'John', role: 'teen', is_active: true },
    { id: 'm-emma', family_id: FAM, display_name: 'Emma', role: 'child', is_active: true },
    { id: 'm-old', family_id: FAM, display_name: 'Gone', role: 'adult', is_active: false },
  ]);
  const ev = { category: 'other', ends_at: null, all_day: false, recurrence: 'none', recurrence_until: null, assignee_id: null, created_by: 'm-sarah' };
  db.seed('calendar_events', [
    { ...ev, id: 'e-today', family_id: FAM, title: 'Soccer practice', starts_at: '2026-12-18T21:30:00Z', assignee_id: 'm-john' },
    { ...ev, id: 'e-next-month', family_id: FAM, title: 'Far away', starts_at: '2027-01-20T21:30:00Z' },
    { ...ev, id: 'e-other-family', family_id: OTHER, title: 'Not ours', starts_at: '2026-12-18T21:30:00Z' },
    { ...ev, id: 'e-weekly', family_id: FAM, title: 'Piano lesson', starts_at: '2026-12-04T23:00:00Z', recurrence: 'weekly', assignee_id: 'm-emma' },
  ]);
  db.seed('appointments', [{ id: 'a-emma', family_id: FAM, member_id: 'm-emma', title: 'Dentist', starts_at: '2026-12-18T20:30:00Z', ends_at: null, created_by: 'm-sarah' }]);
  db.seed('reminders', [{ id: 'r-1', family_id: FAM, title: 'Bring permission slip', remind_at: '2026-12-18T13:00:00Z', is_done: false, member_id: 'm-john', created_by: 'm-sarah' }]);
  db.seed('chores', [{ id: 'ch-1', family_id: FAM, title: 'Take out trash' }]);
  db.seed('chore_assignments', [{ id: 'ca-1', family_id: FAM, chore_id: 'ch-1', member_id: 'm-john', status: 'todo', due_at: '2026-12-18T23:00:00Z', approved_at: null, submitted_at: null }]);
  db.seed('todo_items', []);
  db.seed('approval_requests', [{ id: 'ar-1', family_id: FAM, title: 'New cleats', status: 'pending', amount_cents: 4500, requested_by_member_id: 'm-john', expires_at: null, created_at: '2026-12-17T00:00:00Z' }]);
  db.seed('parent_approvals', []);
  db.seed('bills', [{ id: 'b-1', family_id: FAM, name: 'Electric bill', due_date: '2026-12-20', status: 'upcoming', created_by: 'm-sarah' }]);
  return db;
}

function scopeFor(db: unknown, memberId: string, role: string): ServiceScope {
  return { db, familyId: FAM, userId: `u-${memberId}`, memberId, role, actorKind: 'member', tz: TZ } as unknown as ServiceScope;
}

describe('a briefing read from the family’s rows', () => {
  it('reads only this family’s rows inside the window and expands a weekly event', async () => {
    const read = await readBriefingRows(household() as never, FAM, '2026-12-18', TZ);
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    const ids = (read.rows.calendarEvents ?? []).map((e) => `${e.id}@${e.starts_at.slice(0, 10)}`);
    expect(ids).toContain('e-today@2026-12-18');
    expect(ids).toContain('e-weekly@2026-12-18');
    expect(ids).toContain('e-weekly@2026-12-25');
    expect(ids.some((id) => id.startsWith('e-next-month') || id.startsWith('e-other-family'))).toBe(false);
    expect(read.rows.choreAssignments?.[0]?.chores?.title).toBe('Take out trash');
  });

  it('gives a parent the whole day, Emma’s appointment and the money decision', async () => {
    const result = await briefingForMember(scopeFor(household(), 'm-sarah', 'parent'), 'morning', { now: NOW });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.rewritten).toBe(false);
    const ids = result.briefing.sections.flatMap((s) => s.items.map((i) => `${i.sourceTable}:${i.sourceId}`));
    expect(ids).toEqual(expect.arrayContaining([
      'calendar_events:e-today', 'calendar_events:e-weekly', 'appointments:a-emma', 'reminders:r-1',
      'chore_assignments:ca-1', 'approval_requests:ar-1',
    ]));
    expect(result.text).toContain('Emma has an appointment at 3:30 PM');
    expect(result.text).toContain('one spending request awaiting approval');
  });

  it('leaves a parent’s money decision and Emma’s appointment out of John’s briefing', async () => {
    const result = await briefingForMember(scopeFor(household(), 'm-john', 'teen'), 'morning', { now: NOW });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const ids = result.briefing.sections.flatMap((s) => s.items.map((i) => `${i.sourceTable}:${i.sourceId}`));
    expect(ids).toContain('calendar_events:e-today');
    expect(ids).toContain('chore_assignments:ca-1');
    expect(ids.some((id) => id.startsWith('appointments:') || id.startsWith('approval_requests:') || id.startsWith('bills:'))).toBe(false);
    expect(result.text).not.toMatch(/appointment|spending request/);
  });

  it('makes no briefing for someone not active in the family', async () => {
    const result = await briefingForMember(scopeFor(household(), 'm-old', 'adult'), 'morning', { now: NOW });
    expect(result.ok).toBe(false);
  });

  it('makes no briefing at all when one table cannot be read', async () => {
    const db = household();
    const realFrom = db.from.bind(db);
    (db as unknown as { from: (t: string) => unknown }).from = (table: string) => {
      if (table === 'reminders') throw new Error('connection reset');
      return realFrom(table);
    };
    const result = await briefingForMember(scopeFor(db, 'm-sarah', 'parent'), 'morning', { now: NOW });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.unread).toContain('reminders');
  });
});
