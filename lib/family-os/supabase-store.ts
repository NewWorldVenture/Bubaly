// The Family OS store over Supabase (roadmap phase 1).
//
// Where each record lives:
//   family, members      public.families / public.family_members (active only)
//   switch, CoS paused   public.family_os_settings
//   member bots          public.family_os_member_bots
//   events               public.calendar_events, the family's real calendar,
//                        plus public.family_os_event_links for who it is for
//   workflows, approvals public.family_os_workflows / public.family_os_approvals
//   notifications, audit public.family_os_notifications / public.family_os_audit
//
// The client handed in is the SERVICE client: every family_os_* table refuses
// member writes (20261218150000), and lib/family-os/policy.ts has already
// authorized the member before the Chief of Staff calls a write here. Every
// query still names the family, and every read checks the row's family, so a
// guessed id from another household is refused here as well as by the
// database's triggers.
//
// Busy time is read by `readCalendar`. Production uses the family calendar's
// own availability reader (recurring events, all-day events and subscribed
// feeds included, lib/calendar/availability.ts); tests may pass a simpler one.

import type { SupabaseClient } from '@supabase/supabase-js';
import { readCalendarAvailability, type CalendarAvailabilityOccurrence } from '@/lib/calendar/availability';
import { instantCalendarBounds } from '@/lib/briefing/calendar-window';
import type { TrustRole } from '@/lib/trust/engine';
import { TenantMismatchError, type FamilyOsStore } from './store';
import {
  MESSAGE_EDGES, PERMISSION_LEVELS,
  type Approval, type AuditEntry, type BotMessage, type CalendarEvent, type CommIdentity, type Family, type FamilyMember,
  type MemberBot, type MessageEdge, type Notification, type PermissionLevel, type ProposedSlot, type Workflow, type WorkflowStep,
} from './types';

// The family_os_* tables are newer than lib/database.types.ts, so this module
// uses the untyped client and checks every row it reads.
type Db = SupabaseClient;
type Row = Record<string, unknown>;

/** Every event that overlaps the window, with its owner (a member, or null for the whole family). */
export type CalendarReader = (input: {
  familyId: string; timezone: string; from: string; to: string;
}) => Promise<Array<{ id: string; title: string; startsAt: string; endsAt: string; ownerMemberId: string | null }>>;

const TRUST_ROLES: readonly TrustRole[] = ['parent', 'adult', 'teen', 'child', 'caregiver', 'guest'];
const NOT_SET_UP: CommIdentity['status'] = 'not_set_up';

export class FamilyOsStoreError extends Error {
  constructor(what: string) {
    super(`The family OS could not ${what}.`);
  }
}

function must<T>(result: { data: T; error: unknown }, what: string): T {
  if (result.error) throw new FamilyOsStoreError(what);
  return result.data;
}

const str = (value: unknown): string => (typeof value === 'string' ? value : '');
const strOrNull = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);
const ids = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []);
const iso = (value: unknown): string => new Date(str(value)).toISOString();

/** "The Smith Family" → "smith". Display only: no address is created from it. */
export function familySlug(name: string): string {
  const words = name.toLowerCase().replace(/[^a-z0-9\s-]/g, ' ').split(/\s+/).filter((w) => w && w !== 'the' && w !== 'family');
  return (words.join('-') || 'family').slice(0, 40);
}

function noIdentity(kind: CommIdentity['kind']): CommIdentity {
  return { kind, value: null, status: NOT_SET_UP };
}

function slotsFrom(value: unknown): ProposedSlot[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const o = item as Row;
    return typeof o?.startsAt === 'string' && typeof o?.endsAt === 'string' && typeof o?.label === 'string'
      ? [{ startsAt: o.startsAt, endsAt: o.endsAt, label: o.label }] : [];
  });
}

function stepsFrom(value: unknown): WorkflowStep[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const o = item as Row;
    return typeof o?.kind === 'string' && typeof o?.at === 'string' && typeof o?.actor === 'string' && typeof o?.detail === 'string'
      ? [{ kind: o.kind as WorkflowStep['kind'], at: o.at, actor: o.actor, detail: o.detail }] : [];
  });
}

/** The production reader: the family calendar's own availability, occupied time only. */
export function familyCalendarReader(db: Db): CalendarReader {
  return async ({ familyId, timezone, from, to }) => {
    const bounds = instantCalendarBounds(from, to, timezone);
    const result = await readCalendarAvailability(db as never, familyId, bounds, timezone);
    if (result.error) throw new FamilyOsStoreError('read the family calendar');
    return busyFromAvailability(result.data, from, to);
  };
}

/** Occupied, overlapping occurrences only; a feed event with no member is the whole family's. */
export function busyFromAvailability(rows: CalendarAvailabilityOccurrence[], from: string, to: string) {
  const fromMs = Date.parse(from), toMs = Date.parse(to);
  return rows
    .filter((row) => row.occupied && row.interval.start < toMs && row.interval.end > fromMs)
    .map((row) => ({
      id: row.kind === 'native' ? row.event.id : row.occurrenceKey,
      title: row.title ?? '',
      startsAt: new Date(row.interval.start).toISOString(),
      endsAt: new Date(row.interval.end).toISOString(),
      ownerMemberId: row.attribution.kind === 'member' ? row.attribution.memberId : null,
    }));
}

function botFromRow(b: Row, familyId: string): MemberBot {
  return {
    id: str(b.id), familyId, memberId: str(b.member_id), displayName: str(b.display_name),
    permissionLevel: (PERMISSION_LEVELS as readonly string[]).includes(str(b.permission_level))
      ? (str(b.permission_level) as PermissionLevel) : 'observe',
    paused: b.paused === true,
    email: noIdentity('email'), phone: noIdentity('phone'),
  };
}

export class SupabaseFamilyOsStore implements FamilyOsStore {
  readonly provider = 'bubaly' as const;
  private readonly readCalendar: CalendarReader;
  private readonly timezones = new Map<string, string>();

  constructor(private readonly db: Db, options: { readCalendar?: CalendarReader } = {}) {
    this.readCalendar = options.readCalendar ?? familyCalendarReader(db);
  }

  private owned(familyId: string, row: Row | null): Row | null {
    if (!row) return null;
    if (str(row.family_id) !== familyId) throw new TenantMismatchError();
    return row;
  }

  /** Every member has a bot. Creates the member's with sharing off when none exists; a second caller gets the same row. */
  async ensureMemberBot(familyId: string, memberId: string, level: MemberBot['permissionLevel']): Promise<MemberBot> {
    const select = 'id, family_id, member_id, display_name, permission_level, paused, share_free_busy';
    const read = async () => (must(
      await this.db.from('family_os_member_bots').select(select).eq('family_id', familyId).eq('member_id', memberId).maybeSingle(),
      'read the member bot',
    ) as Row | null);
    const existing = await read();
    if (existing) return botFromRow(existing, familyId);
    const member = must(
      await this.db.from('family_members').select('id, display_name').eq('id', memberId).eq('family_id', familyId).eq('is_active', true).maybeSingle(),
      'read the member',
    ) as Row | null;
    if (!member) throw new TenantMismatchError();
    must(await this.db.from('family_os_member_bots').upsert({
      family_id: familyId, member_id: memberId, display_name: `${str(member.display_name) || 'Someone'}'s Bubaly`.slice(0, 80),
      permission_level: level, paused: false, share_free_busy: false,
    }, { onConflict: 'member_id', ignoreDuplicates: true }).select('id'), 'set up the member bot');
    const created = await read();
    if (!created) throw new FamilyOsStoreError('The member bot was not saved.');
    return botFromRow(created, familyId);
  }

  /** The family, or null when it does not exist or its family OS switch is off. */
  async getFamily(familyId: string): Promise<Family | null> {
    const [family, settings, members, bots] = await Promise.all([
      this.db.from('families').select('id, name, timezone').eq('id', familyId).maybeSingle(),
      this.db.from('family_os_settings').select('enabled, chief_of_staff_paused').eq('family_id', familyId).maybeSingle(),
      this.db.from('family_members').select('id, family_id, display_name, role, is_active').eq('family_id', familyId).eq('is_active', true),
      this.db.from('family_os_member_bots').select('id, family_id, member_id, display_name, permission_level, paused, share_free_busy, retired_at').eq('family_id', familyId),
    ]);
    const familyRow = must(family, 'read the family') as Row | null;
    const settingsRow = must(settings, 'read the family OS switch') as Row | null;
    if (!familyRow || settingsRow?.enabled !== true) return null;
    // A retired bot belonged to a member who left the family
    // (20261218174500_every_member_gets_a_personal_bot.sql): it is paused and
    // its addresses are given up. The Chief of Staff never sends it work, and
    // its old busy-time consent speaks for nobody, so it is dropped here as
    // well as by the active-member filter below. The two can disagree: a
    // member brought back has their bot un-retired by the same trigger, but
    // that step never blocks the rejoin, so a failed one leaves an active
    // member with a retired bot — which stays out until it is restored.
    const botRows = ((must(bots, 'read the member bots') as Row[] | null) ?? [])
      .filter((b) => b.retired_at === null || b.retired_at === undefined);
    const memberRows = (must(members, 'read the family members') as Row[] | null) ?? [];
    const timezone = str(familyRow.timezone) || 'UTC';
    this.timezones.set(familyId, timezone);

    const consent = new Map(botRows.map((b) => [str(b.member_id), b.share_free_busy === true]));
    const familyMembers: FamilyMember[] = memberRows
      .filter((m) => str(m.family_id) === familyId && TRUST_ROLES.includes(str(m.role) as TrustRole))
      .map((m) => ({
        id: str(m.id), familyId, name: str(m.display_name) || 'Someone', role: str(m.role) as TrustRole,
        shareFreeBusyWithChiefOfStaff: consent.get(str(m.id)) ?? false,
      }));
    const memberIds = new Set(familyMembers.map((m) => m.id));
    const memberBots: MemberBot[] = botRows
      .filter((b) => str(b.family_id) === familyId && memberIds.has(str(b.member_id)))
      .map((b) => botFromRow(b, familyId));

    return {
      id: familyId, name: str(familyRow.name), slug: familySlug(str(familyRow.name)), timezone,
      chiefOfStaff: {
        id: `cos:${familyId}`, familyId, displayName: 'Bubaly', paused: settingsRow.chief_of_staff_paused === true,
        email: noIdentity('email'), phone: noIdentity('phone'),
      },
      members: familyMembers,
      memberBots,
    };
  }

  private async timezone(familyId: string): Promise<string> {
    const known = this.timezones.get(familyId);
    if (known) return known;
    const row = must(await this.db.from('families').select('timezone').eq('id', familyId).maybeSingle(), 'read the family') as Row | null;
    const timezone = str(row?.timezone) || 'UTC';
    this.timezones.set(familyId, timezone);
    return timezone;
  }

  private async attendeesFor(familyId: string, eventIds: string[]): Promise<Map<string, { workflowId: string; attendees: string[] }>> {
    const links = new Map<string, { workflowId: string; attendees: string[] }>();
    if (eventIds.length === 0) return links;
    const rows = (must(
      await this.db.from('family_os_event_links').select('event_id, family_id, workflow_id, attendee_member_ids')
        .eq('family_id', familyId).in('event_id', eventIds),
      'read who an event is for',
    ) as Row[] | null) ?? [];
    for (const row of rows) {
      if (str(row.family_id) !== familyId) continue;
      links.set(str(row.event_id), { workflowId: str(row.workflow_id), attendees: ids(row.attendee_member_ids) });
    }
    return links;
  }

  async listEvents(familyId: string, range: { from: string; to: string }, memberId?: string): Promise<CalendarEvent[]> {
    const timezone = await this.timezone(familyId);
    const busy = await this.readCalendar({ familyId, timezone, from: range.from, to: range.to });
    const links = await this.attendeesFor(familyId, [...new Set(busy.map((e) => e.id))]);
    return busy
      .map((e): CalendarEvent => {
        const link = links.get(e.id);
        return {
          id: e.id, familyId, title: e.title, startsAt: e.startsAt, endsAt: e.endsAt,
          ownerMemberId: e.ownerMemberId, attendeeMemberIds: link?.attendees ?? [], visibility: 'shared', provider: 'bubaly',
          ...(link ? { createdByWorkflowId: link.workflowId } : {}),
        };
      })
      .filter((e) => !memberId || e.ownerMemberId === memberId || e.attendeeMemberIds.includes(memberId))
      .sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.id.localeCompare(b.id));
  }

  async insertEvent(event: CalendarEvent): Promise<void> {
    if (!event.createdByWorkflowId) throw new FamilyOsStoreError('add an event that no plan made');
    const workflow = this.owned(event.familyId, must(
      await this.db.from('family_os_workflows').select('id, family_id, requested_by_member_id').eq('id', event.createdByWorkflowId).maybeSingle(),
      'read the plan',
    ) as Row | null);
    if (!workflow) throw new FamilyOsStoreError('find the plan for this event');
    const requester = must(
      await this.db.from('family_members').select('user_id, family_id').eq('id', str(workflow.requested_by_member_id)).maybeSingle(),
      'read who asked',
    ) as Row | null;
    if (requester && str(requester.family_id) !== event.familyId) throw new TenantMismatchError();

    // The event is the asker's, as calendar_events' author rule expects
    // (0339: an approved replay writes the asker, not the approver).
    must(await this.db.from('calendar_events').insert({
      id: event.id, family_id: event.familyId, title: event.title, starts_at: event.startsAt, ends_at: event.endsAt,
      all_day: false, category: 'general', recurrence: 'none', assignee_id: event.ownerMemberId,
      created_by: strOrNull(requester?.user_id), idempotency_key: `family-os:${event.createdByWorkflowId}`,
    }), 'add the event to the family calendar');
    const link = await this.db.from('family_os_event_links').insert({
      event_id: event.id, family_id: event.familyId, workflow_id: event.createdByWorkflowId, attendee_member_ids: event.attendeeMemberIds,
    });
    if (link.error) {
      // Never leave an event the plan does not own: take it back out, and say
      // so if even that did not land.
      const undone = await this.db.from('calendar_events').delete().eq('id', event.id).eq('family_id', event.familyId).select('id');
      if (undone.error || (undone.data ?? []).length !== 1) throw new FamilyOsStoreError('record who the event is for, or take the event back out');
      throw new FamilyOsStoreError('record who the event is for');
    }
  }

  async getEvent(familyId: string, id: string): Promise<CalendarEvent | null> {
    const row = this.owned(familyId, must(
      await this.db.from('calendar_events').select('id, family_id, title, starts_at, ends_at, assignee_id').eq('id', id).maybeSingle(),
      'read the event',
    ) as Row | null);
    if (!row) return null;
    const link = (await this.attendeesFor(familyId, [id])).get(id);
    return {
      id: str(row.id), familyId, title: str(row.title), startsAt: iso(row.starts_at),
      endsAt: row.ends_at ? iso(row.ends_at) : new Date(Date.parse(str(row.starts_at)) + 3_600_000).toISOString(),
      ownerMemberId: strOrNull(row.assignee_id), attendeeMemberIds: link?.attendees ?? [], visibility: 'shared', provider: 'bubaly',
      ...(link ? { createdByWorkflowId: link.workflowId } : {}),
    };
  }

  private approvalFrom(row: Row): Approval {
    const status = str(row.status) as Approval['status'];
    return {
      id: str(row.id), familyId: str(row.family_id), workflowId: str(row.workflow_id), title: str(row.title), summary: str(row.summary),
      requestedBy: str(row.requested_by_member_id), attendeeMemberIds: ids(row.attendee_member_ids),
      approverMemberIds: ids(row.approver_member_ids), options: slotsFrom(row.options), status, expiresAt: iso(row.expires_at),
      ...(row.decided_by_member_id ? { decidedBy: str(row.decided_by_member_id) } : {}),
      ...(row.decided_at ? { decidedAt: iso(row.decided_at) } : {}),
      ...(typeof row.chosen_option === 'number' ? { chosenOption: row.chosen_option } : {}),
    };
  }

  async insertApproval(approval: Approval): Promise<void> {
    must(await this.db.from('family_os_approvals').insert({
      id: approval.id, family_id: approval.familyId, workflow_id: approval.workflowId, title: approval.title, summary: approval.summary,
      requested_by_member_id: approval.requestedBy, attendee_member_ids: approval.attendeeMemberIds,
      approver_member_ids: approval.approverMemberIds, options: approval.options, status: approval.status, expires_at: approval.expiresAt,
    }), 'save the approval');
    // The members a plan is for may read it (the read rule names them).
    const named = (must(await this.db.from('family_os_workflows').update({ attendee_member_ids: approval.attendeeMemberIds })
      .eq('id', approval.workflowId).eq('family_id', approval.familyId).select('id'), 'save who the plan is for') as Row[] | null) ?? [];
    if (named.length !== 1) throw new TenantMismatchError();
  }

  async getApproval(familyId: string, id: string): Promise<Approval | null> {
    const row = this.owned(familyId, must(
      await this.db.from('family_os_approvals').select('*').eq('id', id).maybeSingle(), 'read the approval',
    ) as Row | null);
    return row ? this.approvalFrom(row) : null;
  }

  async decideApproval(familyId: string, id: string, from: Approval['status'], patch: Partial<Approval>): Promise<Approval | null> {
    const update: Row = {};
    if (patch.status) update.status = patch.status;
    if (patch.decidedBy) update.decided_by_member_id = patch.decidedBy;
    // A decided approval always says when; an expiry is recorded when it is noticed.
    if (patch.decidedAt || (patch.status && patch.status !== 'pending')) update.decided_at = patch.decidedAt ?? new Date().toISOString();
    if (patch.chosenOption !== undefined) update.chosen_option = patch.chosenOption;
    const rows = (must(
      await this.db.from('family_os_approvals').update(update).eq('id', id).eq('family_id', familyId).eq('status', from).select('*'),
      'record the decision',
    ) as Row[] | null) ?? [];
    const row = rows[0];
    return row && str(row.family_id) === familyId ? this.approvalFrom(row) : null;
  }

  private workflowRow(workflow: Workflow): Row {
    return {
      family_id: workflow.familyId, kind: workflow.kind, request_text: workflow.requestText || '(empty)',
      requested_by_member_id: workflow.requestedBy, state: workflow.state, steps: workflow.steps,
      approval_id: workflow.approvalId ?? null, event_id: workflow.eventId ?? null,
    };
  }

  async insertWorkflow(workflow: Workflow): Promise<void> {
    must(await this.db.from('family_os_workflows').insert({ id: workflow.id, ...this.workflowRow(workflow) }), 'save the plan');
  }

  async getWorkflow(familyId: string, id: string): Promise<Workflow | null> {
    const row = this.owned(familyId, must(
      await this.db.from('family_os_workflows').select('*').eq('id', id).maybeSingle(), 'read the plan',
    ) as Row | null);
    if (!row) return null;
    return {
      id: str(row.id), familyId, kind: str(row.kind) === 'specialist_request' ? 'specialist_request' : 'schedule_family_event', requestText: str(row.request_text),
      requestedBy: str(row.requested_by_member_id), state: str(row.state) as Workflow['state'], steps: stepsFrom(row.steps),
      ...(row.approval_id ? { approvalId: str(row.approval_id) } : {}),
      ...(row.event_id ? { eventId: str(row.event_id) } : {}),
    };
  }

  async saveWorkflow(workflow: Workflow): Promise<void> {
    const row = this.workflowRow(workflow);
    delete row.family_id;
    delete row.requested_by_member_id;
    const saved = (must(
      await this.db.from('family_os_workflows').update(row).eq('id', workflow.id).eq('family_id', workflow.familyId).select('id'),
      'save the plan',
    ) as Row[] | null) ?? [];
    if (saved.length !== 1) throw new TenantMismatchError();
  }

  async insertNotification(notification: Notification): Promise<void> {
    must(await this.db.from('family_os_notifications').insert({
      id: notification.id, family_id: notification.familyId, workflow_id: notification.workflowId,
      to_member_id: notification.toMemberId, channel: notification.channel, body: notification.body, delivery: notification.delivery,
    }), 'record the notice');
  }

  async listNotifications(familyId: string, workflowId?: string): Promise<Notification[]> {
    let query = this.db.from('family_os_notifications').select('*').eq('family_id', familyId);
    if (workflowId) query = query.eq('workflow_id', workflowId);
    const rows = (must(await query.order('created_at').order('id'), 'read the notices') as Row[] | null) ?? [];
    return rows.filter((r) => str(r.family_id) === familyId).map((r) => ({
      id: str(r.id), familyId, workflowId: str(r.workflow_id), toMemberId: str(r.to_member_id), channel: 'in_app',
      body: str(r.body), delivery: str(r.delivery) === 'demo_recorded' ? 'demo_recorded' : 'recorded',
    }));
  }

  async insertMessage(message: BotMessage): Promise<void> {
    if (!MESSAGE_EDGES.includes(message.edge)) throw new FamilyOsStoreError('That is not a family hub message.');
    must(await this.db.from('family_os_messages').insert({
      id: message.id, family_id: message.familyId, member_id: message.memberId, edge: message.edge,
      workflow_id: message.workflowId, body: message.body.slice(0, 4000), created_at: message.at,
    }), 'record the message');
  }

  async listMessages(familyId: string, filter: { workflowId?: string; memberId?: string } = {}): Promise<BotMessage[]> {
    let query = this.db.from('family_os_messages').select('*').eq('family_id', familyId);
    if (filter.workflowId) query = query.eq('workflow_id', filter.workflowId);
    if (filter.memberId) query = query.eq('member_id', filter.memberId);
    const rows = (must(await query.order('created_at').order('id'), 'read the messages') as Row[] | null) ?? [];
    return rows.filter((r) => str(r.family_id) === familyId && MESSAGE_EDGES.includes(str(r.edge) as MessageEdge)).map((r) => ({
      id: str(r.id), familyId, memberId: str(r.member_id), edge: str(r.edge) as MessageEdge,
      workflowId: r.workflow_id ? str(r.workflow_id) : null, body: str(r.body), at: str(r.created_at),
    }));
  }

  async audit(entry: AuditEntry): Promise<void> {
    must(await this.db.from('family_os_audit').insert({
      family_id: entry.familyId, at: entry.at, actor: entry.actor.slice(0, 200), action: entry.action.slice(0, 100),
      target: (entry.target || '-').slice(0, 200), detail: entry.detail.slice(0, 4000),
    }), 'write the audit log');
  }

  async listAudit(familyId: string): Promise<AuditEntry[]> {
    const rows = (must(
      await this.db.from('family_os_audit').select('family_id, at, actor, action, target, detail').eq('family_id', familyId).order('id'),
      'read the audit log',
    ) as Row[] | null) ?? [];
    return rows.filter((r) => str(r.family_id) === familyId).map((r) => ({
      familyId, at: iso(r.at), actor: str(r.actor), action: str(r.action), target: str(r.target) === '-' ? '' : str(r.target), detail: str(r.detail),
    }));
  }
}
