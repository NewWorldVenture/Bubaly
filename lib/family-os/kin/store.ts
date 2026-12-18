// Storage port for linked families, plus the in-memory adapter tests and the
// demo use. The Supabase tables are in
// supabase/migrations/20261218190000_linked_families_plan_together.sql.
//
// A link is the only record two families share. Everything else belongs to
// exactly one family and every read names that family: a host's shared event,
// a guest's received invite, a subject's care grant. A family therefore never
// reads another family's rows, even through an id it learned from a message.

import { TenantMismatchError } from '../store';
import type {
  CareCheckinRecord, CareGrant, KinGrant, KinLink, KinMessage, KinNotice, ReceivedInvite, SharedEvent,
} from './types';

export interface KinStore {
  insertLink(link: KinLink): Promise<void>;
  /** By id, for a family on either side of it (or the inviter, while pending). */
  getLink(familyId: string, linkId: string): Promise<KinLink | null>;
  /** Pending links whose code hash matches. The only lookup that is not family-scoped: it is how a code is redeemed. */
  findPendingLinkByCodeHash(codeHash: string): Promise<KinLink | null>;
  /** Compare-and-set on status. */
  updateLink(linkId: string, fromStatus: KinLink['status'], patch: Partial<KinLink>): Promise<KinLink | null>;
  listLinks(familyId: string): Promise<KinLink[]>;

  upsertGrant(grant: KinGrant): Promise<void>;
  getGrant(familyId: string, linkId: string): Promise<KinGrant | null>;

  /** False when (fromFamilyId, idempotencyKey) was already stored. */
  insertMessage(message: KinMessage): Promise<boolean>;
  listMessages(familyId: string, opts?: { since?: string; linkId?: string }): Promise<KinMessage[]>;

  insertSharedEvent(event: SharedEvent): Promise<void>;
  getSharedEvent(hostFamilyId: string, eventId: string): Promise<SharedEvent | null>;
  saveSharedEvent(event: SharedEvent): Promise<void>;
  listSharedEvents(hostFamilyId: string): Promise<SharedEvent[]>;
  /** The event holding an outside guest's RSVP token. Not family-scoped: the token is the only key an outside guest has. */
  findEventByOutsideTokenHash(tokenHash: string): Promise<SharedEvent | null>;

  upsertReceivedInvite(invite: ReceivedInvite): Promise<void>;
  getReceivedInvite(familyId: string, hostFamilyId: string, eventId: string): Promise<ReceivedInvite | null>;
  listReceivedInvites(familyId: string): Promise<ReceivedInvite[]>;

  insertCareGrant(grant: CareGrant): Promise<void>;
  saveCareGrant(grant: CareGrant): Promise<void>;
  listCareGrants(familyId: string): Promise<CareGrant[]>;
  insertCareRecord(record: CareCheckinRecord): Promise<void>;
  listCareRecords(familyId: string): Promise<CareCheckinRecord[]>;

  insertNotice(notice: KinNotice): Promise<void>;
  listNotices(familyId: string, memberId?: string): Promise<KinNotice[]>;
}

const clone = <T>(value: T): T => structuredClone(value);

export class InMemoryKinStore implements KinStore {
  private links = new Map<string, KinLink>();
  private grants = new Map<string, KinGrant>();
  private messages: KinMessage[] = [];
  private events = new Map<string, SharedEvent>();
  private invites = new Map<string, ReceivedInvite>();
  private careGrants = new Map<string, CareGrant>();
  private careRecords: CareCheckinRecord[] = [];
  private notices: KinNotice[] = [];

  async insertLink(link: KinLink) {
    if (this.links.has(link.id)) throw new Error('Duplicate link id');
    this.links.set(link.id, clone(link));
  }

  async getLink(familyId: string, linkId: string) {
    const link = this.links.get(linkId);
    if (!link) return null;
    if (link.inviterFamilyId !== familyId && link.inviteeFamilyId !== familyId) throw new TenantMismatchError();
    return clone(link);
  }

  async findPendingLinkByCodeHash(codeHash: string) {
    const link = [...this.links.values()].find((l) => l.status === 'pending' && l.codeHash === codeHash);
    return link ? clone(link) : null;
  }

  async updateLink(linkId: string, fromStatus: KinLink['status'], patch: Partial<KinLink>) {
    const current = this.links.get(linkId);
    if (!current || current.status !== fromStatus) return null;
    const next = { ...current, ...patch, id: current.id, inviterFamilyId: current.inviterFamilyId };
    this.links.set(linkId, clone(next));
    return clone(next);
  }

  async listLinks(familyId: string) {
    return [...this.links.values()]
      .filter((l) => l.inviterFamilyId === familyId || l.inviteeFamilyId === familyId)
      .map(clone);
  }

  async upsertGrant(grant: KinGrant) {
    const link = this.links.get(grant.linkId);
    if (!link || (link.inviterFamilyId !== grant.familyId && link.inviteeFamilyId !== grant.familyId)) throw new TenantMismatchError();
    this.grants.set(`${grant.linkId}:${grant.familyId}`, clone(grant));
  }

  async getGrant(familyId: string, linkId: string) {
    const grant = this.grants.get(`${linkId}:${familyId}`);
    return grant ? clone(grant) : null;
  }

  async insertMessage(message: KinMessage) {
    if (this.messages.some((m) => m.fromFamilyId === message.fromFamilyId && m.idempotencyKey === message.idempotencyKey)) return false;
    this.messages.push(clone(message));
    return true;
  }

  async listMessages(familyId: string, opts: { since?: string; linkId?: string } = {}) {
    return this.messages
      .filter((m) => m.fromFamilyId === familyId || m.toFamilyId === familyId)
      .filter((m) => !opts.linkId || m.linkId === opts.linkId)
      .filter((m) => !opts.since || m.sentAt > opts.since)
      .map(clone);
  }

  async insertSharedEvent(event: SharedEvent) {
    if (this.events.has(event.id)) throw new Error('Duplicate shared event id');
    this.events.set(event.id, clone(event));
  }

  async getSharedEvent(hostFamilyId: string, eventId: string) {
    const event = this.events.get(eventId);
    if (!event) return null;
    if (event.hostFamilyId !== hostFamilyId) throw new TenantMismatchError();
    return clone(event);
  }

  async saveSharedEvent(event: SharedEvent) {
    const current = this.events.get(event.id);
    if (!current || current.hostFamilyId !== event.hostFamilyId) throw new TenantMismatchError();
    this.events.set(event.id, clone(event));
  }

  async listSharedEvents(hostFamilyId: string) {
    return [...this.events.values()].filter((e) => e.hostFamilyId === hostFamilyId).map(clone);
  }

  async findEventByOutsideTokenHash(tokenHash: string) {
    const event = [...this.events.values()].find((e) => e.outsideGuests.some((g) => g.tokenHash === tokenHash));
    return event ? clone(event) : null;
  }

  async upsertReceivedInvite(invite: ReceivedInvite) {
    const key = `${invite.familyId}:${invite.hostFamilyId}:${invite.eventId}`;
    const current = this.invites.get(key);
    if (current && current.id !== invite.id) throw new Error('Duplicate received invite');
    this.invites.set(key, clone(invite));
  }

  async getReceivedInvite(familyId: string, hostFamilyId: string, eventId: string) {
    const invite = this.invites.get(`${familyId}:${hostFamilyId}:${eventId}`);
    return invite ? clone(invite) : null;
  }

  async listReceivedInvites(familyId: string) {
    return [...this.invites.values()].filter((i) => i.familyId === familyId).map(clone);
  }

  async insertCareGrant(grant: CareGrant) {
    this.careGrants.set(grant.id, clone(grant));
  }

  async saveCareGrant(grant: CareGrant) {
    const current = this.careGrants.get(grant.id);
    if (!current || current.familyId !== grant.familyId) throw new TenantMismatchError();
    this.careGrants.set(grant.id, clone(grant));
  }

  async listCareGrants(familyId: string) {
    return [...this.careGrants.values()].filter((g) => g.familyId === familyId).map(clone);
  }

  async insertCareRecord(record: CareCheckinRecord) {
    this.careRecords.push(clone(record));
  }

  async listCareRecords(familyId: string) {
    return this.careRecords.filter((r) => r.familyId === familyId).map(clone);
  }

  async insertNotice(notice: KinNotice) {
    this.notices.push(clone(notice));
  }

  async listNotices(familyId: string, memberId?: string) {
    return this.notices.filter((n) => n.familyId === familyId && (!memberId || n.toMemberId === memberId)).map(clone);
  }
}
