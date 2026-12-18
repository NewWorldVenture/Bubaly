// lib/snap/result.ts — the pure parts of handling a snap: its id, the rows a
// step created (so one tap can undo them) and the one line the family reads.
// Kept apart from lib/services/snap so they are tested without a database.
import { createHash } from 'node:crypto';
import type { SnapPlan } from '@/lib/snap/plan';

export type SnapStepResult = {
  label: string;
  tool: string;
  gate: 'auto' | 'parent';
  status: 'done' | 'asked' | 'denied' | 'failed' | 'skipped';
  summary?: string;
  /** Rows this step created, for undo. */
  created?: { table: string; id: string }[];
  approvalId?: string | null;
};

export function snapId(familyId: string, userId: string, captureId: string): string {
  const hash = createHash('sha256').update(JSON.stringify(['snap', familyId, userId, captureId])).digest('hex');
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-8${hash.slice(13, 16)}-${((parseInt(hash[16], 16) & 3) | 8).toString(16)}${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

/** The rows a successful tool call created, read from its output. Pure. */
export function createdRows(tool: string, data: unknown): { table: string; id: string }[] {
  const d = (data ?? {}) as Record<string, unknown>;
  const one = (table: string) => (typeof d.id === 'string' ? [{ table, id: d.id }] : []);
  switch (tool) {
    case 'calendar.createEvent': return one('calendar_events');
    case 'reminders.create': return one('family_reminders');
    case 'tasks.createTodo': return one('todo_items');
    case 'finances.createTransaction': return one('transactions');
    case 'notes.create': return one('notes');
    // A contractor the family already had is theirs, not this snap's.
    case 'home.saveContractor': return d.created === true ? one('home_contractors') : [];
    case 'groceries.addItems':
      return Array.isArray(d.added)
        ? (d.added as { id?: unknown }[]).filter((r) => typeof r.id === 'string').map((r) => ({ table: 'grocery_items', id: r.id as string }))
        : [];
    default: return [];
  }
}

/** The family's one-line answer. Pure; exported for tests. */
export function snapMessage(plan: Pick<SnapPlan, 'kind' | 'title' | 'note'>, results: SnapStepResult[]): string {
  const done = results.filter((r) => r.status === 'done').map((r) => r.summary || r.label);
  const asked = results.filter((r) => r.status === 'asked');
  const blocked = results.filter((r) => r.status === 'denied' || r.status === 'failed');
  const parts: string[] = [];
  if (done.length === 1) parts.push(`${done[0]}.`);
  else if (done.length === 2) parts.push(`${done[0]}, and ${lowerFirst(done[1])}.`);
  else if (done.length > 2) parts.push(`${done[0]}, plus ${done.length - 1} more.`);
  if (asked.length > 0) {
    const reasons = new Set(asked.map((r) => r.label));
    parts.push(asked.length === 1 ? `A parent needs to OK this: ${[...reasons][0]}.` : `A parent needs to OK ${asked.length} things.`);
  }
  if (blocked.length > 0 && done.length === 0 && asked.length === 0) parts.push(`I couldn't do that from your account, so it's waiting in Paperwork.`);
  else if (blocked.length > 0) parts.push(`${blocked.length} step${blocked.length === 1 ? '' : 's'} didn't go through.`);
  if (parts.length === 0) parts.push(plan.note ?? `I kept ${plan.title} in Paperwork.`);
  return parts.join(' ');
}

function lowerFirst(s: string): string {
  return s ? s[0].toLowerCase() + s.slice(1) : s;
}

