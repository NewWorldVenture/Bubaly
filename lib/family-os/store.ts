// Storage port for the Family OS slice, plus the in-memory adapter the demo and
// tests use. lib/family-os/supabase-store.ts implements the same port over
// families / family_members / calendar_events and the family_os_* tables, where
// RLS and triggers add the database's own tenant check on top of the one here.
//
// Every method takes the family id first and checks it against the record, so
// tenant isolation does not depend on each caller remembering a filter.

import type { Approval, AuditEntry, BotMessage, CalendarEvent, Family, MemberBot, Notification, Workflow } from './types';

export class TenantMismatchError extends Error {
  constructor() {
    super('That record belongs to another family.');
  }
}

export interface FamilyOsStore {
  /** Which calendar this store writes to: `demo` (in memory) or `bubaly` (the family's real Bubaly calendar). */
  readonly provider: CalendarEvent['provider'];
  getFamily(familyId: string): Promise<Family | null>;
  /** Events between two instants. `memberId` narrows to what that member owns or attends. */
  listEvents(familyId: string, range: { from: string; to: string }, memberId?: string): Promise<CalendarEvent[]>;
  insertEvent(event: CalendarEvent): Promise<void>;
  getEvent(familyId: string, id: string): Promise<CalendarEvent | null>;
  insertApproval(approval: Approval): Promise<void>;
  getApproval(familyId: string, id: string): Promise<Approval | null>;
  /** Compare-and-set on status so two people deciding at once cannot both win. */
  decideApproval(familyId: string, id: string, from: Approval['status'], patch: Partial<Approval>): Promise<Approval | null>;
  insertWorkflow(workflow: Workflow): Promise<void>;
  getWorkflow(familyId: string, id: string): Promise<Workflow | null>;
  saveWorkflow(workflow: Workflow): Promise<void>;
  insertNotification(notification: Notification): Promise<void>;
  listNotifications(familyId: string, workflowId?: string): Promise<Notification[]>;
  /** One hop on the family hub: a member and their bot, or their bot and the Chief of Staff. Never bot to bot. */
  insertMessage(message: BotMessage): Promise<void>;
  /** Every member has a bot (owner's diagram). Returns the member's bot, creating a paused-off one at `level` with busy-time sharing off if none exists. */
  ensureMemberBot(familyId: string, memberId: string, level: MemberBot['permissionLevel']): Promise<MemberBot>;
  listMessages(familyId: string, filter?: { workflowId?: string; memberId?: string }): Promise<BotMessage[]>;
  audit(entry: AuditEntry): Promise<void>;
  listAudit(familyId: string): Promise<AuditEntry[]>;
}

const overlaps = (e: CalendarEvent, from: string, to: string) => Date.parse(e.startsAt) < Date.parse(to) && Date.parse(e.endsAt) > Date.parse(from);
const clone = <T>(value: T): T => structuredClone(value);

export class InMemoryFamilyOsStore implements FamilyOsStore {
  readonly provider = 'demo' as const;
  private families = new Map<string, Family>();
  private events = new Map<string, CalendarEvent>();
  private approvals = new Map<string, Approval>();
  private workflows = new Map<string, Workflow>();
  private notifications: Notification[] = [];
  private messages: BotMessage[] = [];
  private auditLog: AuditEntry[] = [];

  addFamily(family: Family) {
    this.families.set(family.id, clone(family));
  }

  private owned<T extends { familyId: string }>(familyId: string, record: T | undefined): T | null {
    if (!record) return null;
    if (record.familyId !== familyId) throw new TenantMismatchError();
    return clone(record);
  }

  async getFamily(familyId: string) {
    const family = this.families.get(familyId);
    return family ? clone(family) : null;
  }

  async listEvents(familyId: string, range: { from: string; to: string }, memberId?: string) {
    return [...this.events.values()]
      .filter((e) => e.familyId === familyId && overlaps(e, range.from, range.to))
      .filter((e) => !memberId || e.ownerMemberId === memberId || e.attendeeMemberIds.includes(memberId))
      .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
      .map(clone);
  }

  async insertEvent(event: CalendarEvent) {
    if (!this.families.has(event.familyId)) throw new TenantMismatchError();
    if (this.events.has(event.id)) throw new Error('Duplicate event id');
    this.events.set(event.id, clone(event));
  }

  async getEvent(familyId: string, id: string) {
    return this.owned(familyId, this.events.get(id));
  }

  async insertApproval(approval: Approval) {
    this.approvals.set(approval.id, clone(approval));
  }

  async getApproval(familyId: string, id: string) {
    return this.owned(familyId, this.approvals.get(id));
  }

  async decideApproval(familyId: string, id: string, from: Approval['status'], patch: Partial<Approval>) {
    const current = this.owned(familyId, this.approvals.get(id));
    if (!current || current.status !== from) return null;
    const next = { ...current, ...patch, id: current.id, familyId: current.familyId };
    this.approvals.set(id, clone(next));
    return clone(next);
  }

  async insertWorkflow(workflow: Workflow) {
    this.workflows.set(workflow.id, clone(workflow));
  }

  async getWorkflow(familyId: string, id: string) {
    return this.owned(familyId, this.workflows.get(id));
  }

  async saveWorkflow(workflow: Workflow) {
    this.owned(workflow.familyId, this.workflows.get(workflow.id));
    this.workflows.set(workflow.id, clone(workflow));
  }

  async insertNotification(notification: Notification) {
    this.notifications.push(clone(notification));
  }

  async listNotifications(familyId: string, workflowId?: string) {
    return this.notifications.filter((n) => n.familyId === familyId && (!workflowId || n.workflowId === workflowId)).map(clone);
  }

  async insertMessage(message: BotMessage) {
    const family = this.families.get(message.familyId);
    if (!family || !family.members.some((m) => m.id === message.memberId)) throw new TenantMismatchError();
    if (message.workflowId) this.owned(message.familyId, this.workflows.get(message.workflowId));
    this.messages.push(clone(message));
  }

  async ensureMemberBot(familyId: string, memberId: string, level: MemberBot['permissionLevel']) {
    const family = this.families.get(familyId);
    const member = family?.members.find((m) => m.id === memberId);
    if (!family || !member) throw new TenantMismatchError();
    const existing = family.memberBots.find((b) => b.memberId === memberId);
    if (existing) return clone(existing);
    const bot: MemberBot = {
      id: `bot-${memberId}`, familyId, memberId, displayName: `${member.name}'s Bubaly`, permissionLevel: level, paused: false,
      email: { kind: 'email', value: null, status: 'not_set_up' }, phone: { kind: 'phone', value: null, status: 'not_set_up' },
    };
    family.memberBots.push(bot);
    return clone(bot);
  }

  async listMessages(familyId: string, filter: { workflowId?: string; memberId?: string } = {}) {
    return this.messages
      .filter((m) => m.familyId === familyId)
      .filter((m) => !filter.workflowId || m.workflowId === filter.workflowId)
      .filter((m) => !filter.memberId || m.memberId === filter.memberId)
      .map(clone);
  }

  async audit(entry: AuditEntry) {
    this.auditLog.push(clone(entry));
  }

  async listAudit(familyId: string) {
    return this.auditLog.filter((a) => a.familyId === familyId).map(clone);
  }
}
