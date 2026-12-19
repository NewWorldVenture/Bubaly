// The linked-families store over Supabase: the KinStore port (store.ts) on
// the ten tables of
// supabase/migrations/20261218155756_linked_families_plan_together.sql, plus
// the CareSource that reads a family's own medicine log.
//
// The client handed in is the SERVICE client: members may not write any
// family_os_* table, and links.ts / events.ts / care.ts have already decided
// what the member may do. As in lib/family-os/supabase-store.ts, every query
// still names the family and every row read is checked against it, so an id
// learned from another family's message is refused here as well as by the
// database's triggers. Two lookups are not family-scoped, by the port's own
// contract: a link code is redeemed by its hash, and an outside guest's RSVP
// token is the only key that guest has.
//
// Where a record lives:
//   KinLink              family_os_kin_links
//   KinGrant             family_os_kin_grants
//   KinMessage           family_os_kin_messages
//   SharedEvent          family_os_shared_events, plus its outside guests in
//                        family_os_shared_event_outside_guests and its gift
//                        claims in family_os_shared_event_gift_claims (kept
//                        out of the host-readable event row: a gift is a
//                        surprise). Assembled on read, split on save.
//   ReceivedInvite       family_os_received_invites
//   CareGrant            family_os_care_grants
//   CareCheckinRecord    family_os_care_checkins
//   KinNotice            family_os_kin_notices
//
// SharedEvent.hostName has no column: it is the host family's own name, read
// from public.families on every read.

import type { SupabaseClient } from '@supabase/supabase-js';
import { dayKeyInTz, zonedDayBoundsMs } from '@/lib/services/scope';
import { scheduleCoversDay } from '@/lib/medications/adherence';
import { TenantMismatchError } from '../store';
import { FamilyOsStoreError } from '../supabase-store';
import type { ProposedSlot } from '../types';
import type { KinStore } from './store';
import { settleAll } from '@/lib/supabase/settle';
import {
  CARE_TOPICS, KIN_SCOPES,
  type CareAnswer, type CareCheckinRecord, type CareGrant, type CareSource, type CareTopic, type GuestFamily,
  type InviteAudience, type KinGrant, type KinLink, type KinMessage, type KinNotice, type KinPayload, type KinScope,
  type OutsideGuest, type ReceivedInvite, type RsvpResponse, type SharedEvent, type SharedExtras, type SignupItem,
  type SlotAnswer,
} from './types';

// The kin tables are newer than lib/database.types.ts, so this module uses the
// untyped client and checks every row it reads.
type Db = SupabaseClient;
type Row = Record<string, unknown>;
type Reply = { data: unknown; error: unknown };

const LINKS = 'family_os_kin_links';
const GRANTS = 'family_os_kin_grants';
const MESSAGES = 'family_os_kin_messages';
const EVENTS = 'family_os_shared_events';
const OUTSIDE = 'family_os_shared_event_outside_guests';
const GIFTS = 'family_os_shared_event_gift_claims';
const INVITES = 'family_os_received_invites';
const CARE_GRANTS = 'family_os_care_grants';
const CHECKINS = 'family_os_care_checkins';
const NOTICES = 'family_os_kin_notices';

const LINK_STATUSES: readonly KinLink['status'][] = ['pending', 'active', 'revoked', 'blocked', 'expired'];
const EVENT_STATES: readonly SharedEvent['state'][] = ['draft', 'polling', 'awaiting_lock', 'invited', 'cancelled', 'done'];
const INVITE_STATES: readonly ReceivedInvite['state'][] = ['poll_pending_review', 'poll_answered', 'invited', 'rsvp_sent', 'cancelled'];
const AUDIENCES: readonly InviteAudience[] = ['everyone', 'adults', 'kids'];
const CARE_ANSWERS: readonly CareAnswer[] = ['taken', 'not_yet', 'unknown', 'not_shared'];
const DELIVERIES: readonly OutsideGuest['delivery'][] = ['draft', 'approved', 'sent', 'demo_recorded'];
const DUPLICATE = '23505';

function must<T>(result: { data: T; error: unknown }, what: string): T {
  if (result.error) throw new FamilyOsStoreError(what);
  return result.data;
}

const rows = (result: Reply, what: string): Row[] => (must(result, what) as Row[] | null) ?? [];
const one = (result: Reply, what: string): Row | null => must(result, what) as Row | null;

const str = (value: unknown): string => (typeof value === 'string' ? value : '');
const strOrNull = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);
const ids = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []);
const iso = (value: unknown): string => new Date(str(value)).toISOString();
const isoOrNull = (value: unknown): string | null => (typeof value === 'string' && value ? iso(value) : null);
const int = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : Number(value) || 0);
const oneOf = <T extends string>(allowed: readonly T[], value: unknown, fallback: T): T =>
  (allowed as readonly string[]).includes(str(value)) ? (str(value) as T) : fallback;
/** A "who did it" column: nullable in the table, so an empty id is written as null. */
const who = (value: string | undefined): string | null => (value ? value : null);
const isDuplicate = (error: unknown): boolean => (error as { code?: unknown } | null)?.code === DUPLICATE;

function slotFrom(value: unknown): ProposedSlot | null {
  const o = value as Row | null;
  return o && typeof o.startsAt === 'string' && typeof o.endsAt === 'string' && typeof o.label === 'string'
    ? { startsAt: o.startsAt, endsAt: o.endsAt, label: o.label } : null;
}
const slotsFrom = (value: unknown): ProposedSlot[] =>
  (Array.isArray(value) ? value : []).flatMap((item) => { const slot = slotFrom(item); return slot ? [slot] : []; });
const answersFrom = (value: unknown): SlotAnswer[] | null => (Array.isArray(value) ? (value as SlotAnswer[]) : null);
const rsvpFrom = (value: unknown): RsvpResponse | null =>
  (value && typeof value === 'object' && !Array.isArray(value) ? (value as RsvpResponse) : null);

const EMPTY_EXTRAS = (): SharedExtras => ({ potluck: [], gifts: [], carpool: { offers: [], requests: [] } });
function extrasFrom(value: unknown): SharedExtras {
  const o = value as Partial<SharedExtras> | null;
  if (!o || typeof o !== 'object' || Array.isArray(o)) return EMPTY_EXTRAS();
  return {
    potluck: Array.isArray(o.potluck) ? o.potluck : [],
    gifts: Array.isArray(o.gifts) ? o.gifts : [],
    carpool: {
      offers: Array.isArray(o.carpool?.offers) ? o.carpool.offers : [],
      requests: Array.isArray(o.carpool?.requests) ? o.carpool.requests : [],
    },
  };
}

// ── rows ↔ records ───────────────────────────────────────────────────────────

function linkFrom(row: Row): KinLink {
  return {
    id: str(row.id), inviterFamilyId: str(row.inviter_family_id), inviteeFamilyId: strOrNull(row.invitee_family_id),
    status: oneOf(LINK_STATUSES, row.status, 'expired'), codeHash: str(row.code_hash), codeExpiresAt: iso(row.code_expires_at),
    failedAttempts: int(row.failed_attempts), createdByMemberId: str(row.created_by_member_id), createdAt: iso(row.created_at),
    ...(row.accepted_by_member_id ? { acceptedByMemberId: str(row.accepted_by_member_id) } : {}),
    ...(row.accepted_at ? { acceptedAt: iso(row.accepted_at) } : {}),
    ...(row.ended_by_family_id ? { endedByFamilyId: str(row.ended_by_family_id) } : {}),
    ...(row.ended_at ? { endedAt: iso(row.ended_at) } : {}),
  };
}

/** The columns a link patch writes. `id` and the inviting family never change (as in the in-memory store). */
function linkPatch(patch: Partial<KinLink>): Row {
  const out: Row = {};
  if (patch.inviteeFamilyId !== undefined) out.invitee_family_id = patch.inviteeFamilyId;
  if (patch.status !== undefined) out.status = patch.status;
  if (patch.codeHash !== undefined) out.code_hash = patch.codeHash;
  if (patch.codeExpiresAt !== undefined) out.code_expires_at = patch.codeExpiresAt;
  if (patch.failedAttempts !== undefined) out.failed_attempts = patch.failedAttempts;
  if (patch.createdByMemberId !== undefined) out.created_by_member_id = who(patch.createdByMemberId);
  if ('acceptedByMemberId' in patch) out.accepted_by_member_id = who(patch.acceptedByMemberId);
  if (patch.createdAt !== undefined) out.created_at = patch.createdAt;
  if ('acceptedAt' in patch) out.accepted_at = patch.acceptedAt ?? null;
  if ('endedByFamilyId' in patch) out.ended_by_family_id = patch.endedByFamilyId ?? null;
  if ('endedAt' in patch) out.ended_at = patch.endedAt ?? null;
  return out;
}

function grantFrom(row: Row): KinGrant {
  return {
    linkId: str(row.link_id), familyId: str(row.family_id), label: str(row.label),
    scopes: ids(row.scopes).filter((s): s is KinScope => (KIN_SCOPES as readonly string[]).includes(s)),
    autoAnswerAvailability: row.auto_answer_availability === true,
    updatedByMemberId: str(row.updated_by_member_id), updatedAt: iso(row.updated_at),
  };
}

function messageFrom(row: Row): KinMessage {
  return {
    id: str(row.id), linkId: str(row.link_id), fromFamilyId: str(row.from_family_id), toFamilyId: str(row.to_family_id),
    idempotencyKey: str(row.idempotency_key), sentAt: iso(row.sent_at), payload: row.payload as KinPayload,
  };
}

function outsideGuestRow(event: SharedEvent, guest: OutsideGuest): Row {
  return {
    id: guest.id, event_id: event.id, host_family_id: event.hostFamilyId, name: guest.name, channel: guest.channel,
    address: guest.address, token_hash: guest.tokenHash, token_expires_at: guest.tokenExpiresAt, rsvp: guest.rsvp,
    delivery: guest.delivery,
  };
}

function outsideGuestFrom(row: Row): OutsideGuest {
  return {
    id: str(row.id), name: str(row.name), channel: str(row.channel) === 'sms' ? 'sms' : 'email', address: str(row.address),
    tokenHash: str(row.token_hash), tokenExpiresAt: iso(row.token_expires_at), rsvp: rsvpFrom(row.rsvp),
    delivery: oneOf(DELIVERIES, row.delivery, 'draft'),
  };
}

/** The event row. Gift claims stay out of it: the host's managers can read this row. */
function eventRow(event: SharedEvent): Row {
  const gifts = event.extras.gifts.map((item): SignupItem => ({ ...item, claimedByFamilyId: null }));
  return {
    title: event.title, audience: event.audience, duration_min: event.durationMin, candidate_slots: event.candidateSlots,
    chosen_slot: event.chosenSlot, state: event.state, guests: event.guests, extras: { ...event.extras, gifts },
    note: event.note, answer_by: event.answerBy, rsvp_by: event.rsvpBy, reminders_sent: event.remindersSent,
  };
}

function inviteRow(invite: ReceivedInvite): Row {
  return {
    title: invite.title, host_label: invite.hostLabel, audience: invite.audience, slots: invite.slots, slot: invite.slot,
    poll_answers: invite.pollAnswers, state: invite.state, rsvp: invite.rsvp, calendar_event_id: invite.calendarEventId,
    note: invite.note, extras: invite.extras,
  };
}

function inviteFrom(row: Row): ReceivedInvite {
  return {
    id: str(row.id), familyId: str(row.family_id), linkId: str(row.link_id), hostFamilyId: str(row.host_family_id),
    eventId: str(row.event_id), title: str(row.title), hostLabel: str(row.host_label),
    audience: oneOf(AUDIENCES, row.audience, 'everyone'), slots: slotsFrom(row.slots), slot: slotFrom(row.slot),
    pollAnswers: answersFrom(row.poll_answers), state: oneOf(INVITE_STATES, row.state, 'cancelled'), rsvp: rsvpFrom(row.rsvp),
    calendarEventId: strOrNull(row.calendar_event_id), note: str(row.note), extras: row.extras ? extrasFrom(row.extras) : null,
  };
}

function careGrantFrom(row: Row): CareGrant {
  return {
    id: str(row.id), familyId: str(row.family_id), subjectMemberId: str(row.subject_member_id),
    grantedByMemberId: str(row.granted_by_member_id), linkId: str(row.link_id), askerFamilyId: str(row.asker_family_id),
    askerMemberIds: ids(row.asker_member_ids), topic: oneOf<CareTopic>(CARE_TOPICS, row.topic, 'medication_taken_today'),
    subjectRef: str(row.subject_ref), createdAt: iso(row.created_at),
    ...(row.revoked_at ? { revokedAt: iso(row.revoked_at) } : {}),
  };
}

function careRecordFrom(row: Row): CareCheckinRecord {
  return {
    id: str(row.id), familyId: str(row.family_id), subjectMemberId: str(row.subject_member_id),
    askerFamilyId: str(row.asker_family_id), askerMemberId: str(row.asker_member_id),
    topic: oneOf<CareTopic>(CARE_TOPICS, row.topic, 'medication_taken_today'),
    answer: oneOf(CARE_ANSWERS, row.answer, 'unknown'), at: iso(row.at),
  };
}

function noticeFrom(row: Row): KinNotice {
  return {
    id: str(row.id), familyId: str(row.family_id), toMemberId: str(row.to_member_id), body: str(row.body),
    at: iso(row.at), about: str(row.about),
  };
}

const byIdOrder = <T extends { id: string }>(key: (x: T) => string) => (a: T, b: T) =>
  key(a).localeCompare(key(b)) || a.id.localeCompare(b.id);

// ── the store ────────────────────────────────────────────────────────────────

export class SupabaseKinStore implements KinStore {
  constructor(private readonly db: Db) {}

  /** The row, when it is this family's; a row of another family is refused. */
  private owned(familyId: string, row: Row | null, column = 'family_id'): Row | null {
    if (!row) return null;
    if (str(row[column]) !== familyId) throw new TenantMismatchError();
    return row;
  }

  /** Every row must be this family's. A list query already names it, so a stray row is an error, not something to drop. */
  private allOwned(familyId: string, list: Row[], column = 'family_id'): Row[] {
    for (const row of list) this.owned(familyId, row, column);
    return list;
  }

  private onEitherSide(familyId: string, row: Row): Row {
    if (str(row.inviter_family_id) !== familyId && str(row.invitee_family_id) !== familyId) throw new TenantMismatchError();
    return row;
  }

  // links

  async insertLink(link: KinLink): Promise<void> {
    must(await this.db.from(LINKS).insert({
      id: link.id, inviter_family_id: link.inviterFamilyId, invitee_family_id: link.inviteeFamilyId, status: link.status,
      code_hash: link.codeHash, code_expires_at: link.codeExpiresAt, failed_attempts: link.failedAttempts,
      created_by_member_id: who(link.createdByMemberId), accepted_by_member_id: who(link.acceptedByMemberId),
      created_at: link.createdAt, accepted_at: link.acceptedAt ?? null,
      ended_by_family_id: link.endedByFamilyId ?? null, ended_at: link.endedAt ?? null,
    }), 'save the family link');
  }

  async getLink(familyId: string, linkId: string): Promise<KinLink | null> {
    const row = one(await this.db.from(LINKS).select('*').eq('id', linkId).maybeSingle(), 'read the family link');
    return row ? linkFrom(this.onEitherSide(familyId, row)) : null;
  }

  async findPendingLinkByCodeHash(codeHash: string): Promise<KinLink | null> {
    const found = rows(await this.db.from(LINKS).select('*').eq('code_hash', codeHash).eq('status', 'pending').limit(1), 'look up the link code');
    const row = found.find((r) => str(r.code_hash) === codeHash && str(r.status) === 'pending');
    return row ? linkFrom(row) : null;
  }

  async updateLink(linkId: string, fromStatus: KinLink['status'], patch: Partial<KinLink>): Promise<KinLink | null> {
    const update = linkPatch(patch);
    const result = Object.keys(update).length === 0
      ? await this.db.from(LINKS).select('*').eq('id', linkId).eq('status', fromStatus)
      : await this.db.from(LINKS).update(update).eq('id', linkId).eq('status', fromStatus).select('*');
    const row = rows(result, 'update the family link')[0];
    return row && str(row.id) === linkId ? linkFrom(row) : null;
  }

  async listLinks(familyId: string): Promise<KinLink[]> {
    const [asInviter, asInvitee] = await Promise.all([
      this.db.from(LINKS).select('*').eq('inviter_family_id', familyId),
      this.db.from(LINKS).select('*').eq('invitee_family_id', familyId),
    ]);
    const all = new Map<string, Row>();
    for (const row of [...rows(asInviter, 'read the family links'), ...rows(asInvitee, 'read the family links')]) {
      all.set(str(row.id), this.onEitherSide(familyId, row));
    }
    return [...all.values()].map(linkFrom).sort(byIdOrder((l) => l.createdAt));
  }

  // grants

  async upsertGrant(grant: KinGrant): Promise<void> {
    const link = one(
      await this.db.from(LINKS).select('id, inviter_family_id, invitee_family_id').eq('id', grant.linkId).maybeSingle(),
      'read the family link',
    );
    if (!link) throw new TenantMismatchError();
    this.onEitherSide(grant.familyId, link);
    must(await this.db.from(GRANTS).upsert({
      link_id: grant.linkId, family_id: grant.familyId, label: grant.label, scopes: grant.scopes,
      auto_answer_availability: grant.autoAnswerAvailability, updated_by_member_id: who(grant.updatedByMemberId),
      updated_at: grant.updatedAt,
    }, { onConflict: 'link_id,family_id' }), 'save what this family shares');
  }

  async getGrant(familyId: string, linkId: string): Promise<KinGrant | null> {
    const row = this.owned(familyId, one(
      await this.db.from(GRANTS).select('*').eq('link_id', linkId).eq('family_id', familyId).maybeSingle(),
      'read what this family shares',
    ));
    return row ? grantFrom(row) : null;
  }

  // messages

  async insertMessage(message: KinMessage): Promise<boolean> {
    const result = await this.db.from(MESSAGES).insert({
      id: message.id, link_id: message.linkId, from_family_id: message.fromFamilyId, to_family_id: message.toFamilyId,
      kind: message.payload.kind, payload: message.payload, idempotency_key: message.idempotencyKey, sent_at: message.sentAt,
    });
    if (!result.error) return true;
    if (isDuplicate(result.error)) {
      // A retried send: stored once. Any other duplicate (an id reused) is an error.
      const stored = one(
        await this.db.from(MESSAGES).select('id, from_family_id').eq('from_family_id', message.fromFamilyId)
          .eq('idempotency_key', message.idempotencyKey).maybeSingle(),
        'check for the message',
      );
      if (stored && str(stored.from_family_id) === message.fromFamilyId) return false;
    }
    throw new FamilyOsStoreError('record the message');
  }

  async listMessages(familyId: string, opts: { since?: string; linkId?: string } = {}): Promise<KinMessage[]> {
    const side = (column: 'from_family_id' | 'to_family_id') => {
      let query = this.db.from(MESSAGES).select('*').eq(column, familyId);
      if (opts.linkId) query = query.eq('link_id', opts.linkId);
      // Strictly after: `since` is the last message already seen.
      if (opts.since) query = query.gt('sent_at', opts.since);
      return query;
    };
    const [sent, received] = await Promise.all([side('from_family_id'), side('to_family_id')]);
    const all = new Map<string, Row>();
    for (const row of [...rows(sent, 'read the messages'), ...rows(received, 'read the messages')]) {
      if (str(row.from_family_id) !== familyId && str(row.to_family_id) !== familyId) throw new TenantMismatchError();
      all.set(str(row.id), row);
    }
    return [...all.values()]
      .filter((row) => !opts.linkId || str(row.link_id) === opts.linkId)
      .map((row) => ({ row, message: messageFrom(row) }))
      .filter(({ message }) => !opts.since || Date.parse(message.sentAt) > Date.parse(opts.since))
      .sort((a, b) => a.message.sentAt.localeCompare(b.message.sentAt)
        || str(a.row.created_at).localeCompare(str(b.row.created_at)) || a.message.id.localeCompare(b.message.id))
      .map(({ message }) => message);
  }

  // shared events

  /** Event rows with their outside guests, gift claims and the host's name, all checked against the host. */
  private async assemble(hostFamilyId: string, eventRows: Row[]): Promise<SharedEvent[]> {
    if (eventRows.length === 0) return [];
    this.allOwned(hostFamilyId, eventRows, 'host_family_id');
    const eventIds = eventRows.map((r) => str(r.id));
    const [family, guests, claims] = await Promise.all([
      this.db.from('families').select('id, name').eq('id', hostFamilyId).maybeSingle(),
      this.db.from(OUTSIDE).select('*').eq('host_family_id', hostFamilyId).in('event_id', eventIds),
      this.db.from(GIFTS).select('event_id, host_family_id, item_id, claimed_by_family_id').eq('host_family_id', hostFamilyId).in('event_id', eventIds),
    ]);
    const hostName = str(one(family, 'read the host family')?.name);
    const guestRows = this.allOwned(hostFamilyId, rows(guests, "read the event's guests"), 'host_family_id');
    const claimRows = this.allOwned(hostFamilyId, rows(claims, 'read the gift claims'), 'host_family_id');

    return eventRows.map((row): SharedEvent => {
      const id = str(row.id);
      const claimed = new Map(claimRows.filter((c) => str(c.event_id) === id).map((c) => [str(c.item_id), str(c.claimed_by_family_id)]));
      const extras = extrasFrom(row.extras);
      extras.gifts = extras.gifts.map((item) => ({ ...item, claimedByFamilyId: claimed.get(item.id) ?? null }));
      return {
        id, hostFamilyId, hostName, title: str(row.title), audience: oneOf(AUDIENCES, row.audience, 'everyone'),
        durationMin: int(row.duration_min), candidateSlots: slotsFrom(row.candidate_slots), chosenSlot: slotFrom(row.chosen_slot),
        state: oneOf(EVENT_STATES, row.state, 'draft'),
        guests: Array.isArray(row.guests) ? (row.guests as GuestFamily[]) : [],
        outsideGuests: guestRows.filter((g) => str(g.event_id) === id).map(outsideGuestFrom).sort(byIdOrder((g) => g.id)),
        extras, note: str(row.note), answerBy: iso(row.answer_by), rsvpBy: isoOrNull(row.rsvp_by),
        createdByMemberId: str(row.created_by_member_id), createdAt: iso(row.created_at),
        remindersSent: Array.isArray(row.reminders_sent) ? row.reminders_sent.map(int) : [],
      };
    });
  }

  /** Make this event's outside guests and gift claims exactly what the record says. */
  private async replaceChildren(event: SharedEvent): Promise<void> {
    // Outside guests: drop the ones gone, update the ones kept, add the new.
    const existingGuests = this.allOwned(event.hostFamilyId,
      rows(await this.db.from(OUTSIDE).select('id, event_id, host_family_id').eq('event_id', event.id)
        .eq('host_family_id', event.hostFamilyId), "read the event's guests"), 'host_family_id');
    const kept = new Set(event.outsideGuests.map((g) => g.id));
    const had = new Set(existingGuests.map((g) => str(g.id)));
    const gone = [...had].filter((id) => !kept.has(id));
    if (gone.length > 0) {
      // Reads back what it removed; a row another save already removed is the state we want.
      rows(await this.db.from(OUTSIDE).delete().eq('event_id', event.id).eq('host_family_id', event.hostFamilyId).in('id', gone)
        .select('id'), 'remove a guest from the event');
    }
    for (const guest of event.outsideGuests) {
      const row = outsideGuestRow(event, guest);
      if (had.has(guest.id)) {
        const { id: _id, event_id: _event, host_family_id: _host, ...patch } = row;
        const saved = rows(await this.db.from(OUTSIDE).update(patch).eq('id', guest.id).eq('event_id', event.id)
          .eq('host_family_id', event.hostFamilyId).select('id'), "save the event's guest");
        if (saved.length !== 1) throw new TenantMismatchError();
      } else {
        must(await this.db.from(OUTSIDE).insert(row), "save the event's guest");
      }
    }

    // Gift claims: a claim row is never edited, only dropped and made again,
    // so a claim already stored stays as it is.
    const existingClaims = this.allOwned(event.hostFamilyId,
      rows(await this.db.from(GIFTS).select('event_id, host_family_id, item_id, claimed_by_family_id').eq('event_id', event.id)
        .eq('host_family_id', event.hostFamilyId), 'read the gift claims'),
      'host_family_id');
    const wanted = new Map(event.extras.gifts.filter((g) => g.claimedByFamilyId).map((g) => [g.id, g.claimedByFamilyId as string]));
    const stale = existingClaims.filter((c) => wanted.get(str(c.item_id)) !== str(c.claimed_by_family_id)).map((c) => str(c.item_id));
    if (stale.length > 0) {
      rows(await this.db.from(GIFTS).delete().eq('event_id', event.id).eq('host_family_id', event.hostFamilyId).in('item_id', stale)
        .select('item_id'), 'release a gift claim');
    }
    const standing = new Set(existingClaims.filter((c) => !stale.includes(str(c.item_id))).map((c) => str(c.item_id)));
    const fresh = [...wanted].filter(([itemId]) => !standing.has(itemId)).map(([itemId, claimer]) => ({
      event_id: event.id, host_family_id: event.hostFamilyId, item_id: itemId, claimed_by_family_id: claimer,
    }));
    if (fresh.length > 0) must(await this.db.from(GIFTS).insert(fresh), 'record a gift claim');
  }

  async insertSharedEvent(event: SharedEvent): Promise<void> {
    must(await this.db.from(EVENTS).insert({
      id: event.id, host_family_id: event.hostFamilyId, created_by_member_id: who(event.createdByMemberId),
      created_at: event.createdAt, ...eventRow(event),
    }), 'save the shared event');
    try {
      await this.replaceChildren(event);
    } catch (error) {
      // Never leave half an event: take it back out (its guests and claims go with it).
      const undone = await this.db.from(EVENTS).delete().eq('id', event.id).eq('host_family_id', event.hostFamilyId).select('id');
      if (undone.error || ((undone.data as Row[] | null) ?? []).length !== 1) {
        throw new FamilyOsStoreError("save the event's guests, or take the event back out");
      }
      throw error;
    }
  }

  async getSharedEvent(hostFamilyId: string, eventId: string): Promise<SharedEvent | null> {
    const row = this.owned(hostFamilyId, one(
      await this.db.from(EVENTS).select('*').eq('id', eventId).maybeSingle(), 'read the shared event',
    ), 'host_family_id');
    return row ? (await this.assemble(hostFamilyId, [row]))[0] : null;
  }

  async saveSharedEvent(event: SharedEvent): Promise<void> {
    const saved = rows(await this.db.from(EVENTS).update(eventRow(event)).eq('id', event.id)
      .eq('host_family_id', event.hostFamilyId).select('id, host_family_id'), 'save the shared event');
    if (saved.length !== 1 || str(saved[0].host_family_id) !== event.hostFamilyId) throw new TenantMismatchError();
    await this.replaceChildren(event);
  }

  async listSharedEvents(hostFamilyId: string): Promise<SharedEvent[]> {
    const found = rows(await this.db.from(EVENTS).select('*').eq('host_family_id', hostFamilyId).order('created_at').order('id'),
      'read the shared events');
    return this.assemble(hostFamilyId, found);
  }

  async findEventByOutsideTokenHash(tokenHash: string): Promise<SharedEvent | null> {
    const guest = one(await this.db.from(OUTSIDE).select('event_id, host_family_id, token_hash').eq('token_hash', tokenHash).maybeSingle(),
      'look up the RSVP link');
    if (!guest || str(guest.token_hash) !== tokenHash) return null;
    return this.getSharedEvent(str(guest.host_family_id), str(guest.event_id));
  }

  // received invites

  async upsertReceivedInvite(invite: ReceivedInvite): Promise<void> {
    const current = this.owned(invite.familyId, one(
      await this.db.from(INVITES).select('id, family_id').eq('family_id', invite.familyId)
        .eq('host_family_id', invite.hostFamilyId).eq('event_id', invite.eventId).maybeSingle(),
      'read the invitation',
    ));
    if (current && str(current.id) !== invite.id) throw new FamilyOsStoreError('save a second copy of the same invitation');
    if (current) {
      const saved = rows(await this.db.from(INVITES).update(inviteRow(invite)).eq('id', invite.id).eq('family_id', invite.familyId)
        .select('id'), 'save the invitation');
      if (saved.length !== 1) throw new TenantMismatchError();
      return;
    }
    must(await this.db.from(INVITES).insert({
      id: invite.id, family_id: invite.familyId, link_id: invite.linkId, host_family_id: invite.hostFamilyId,
      event_id: invite.eventId, ...inviteRow(invite),
    }), 'save the invitation');
  }

  async getReceivedInvite(familyId: string, hostFamilyId: string, eventId: string): Promise<ReceivedInvite | null> {
    const row = this.owned(familyId, one(
      await this.db.from(INVITES).select('*').eq('family_id', familyId).eq('host_family_id', hostFamilyId).eq('event_id', eventId).maybeSingle(),
      'read the invitation',
    ));
    return row ? inviteFrom(row) : null;
  }

  async listReceivedInvites(familyId: string): Promise<ReceivedInvite[]> {
    const found = rows(await this.db.from(INVITES).select('*').eq('family_id', familyId).order('created_at').order('id'), 'read the invitations');
    return this.allOwned(familyId, found).map(inviteFrom);
  }

  // care

  async insertCareGrant(grant: CareGrant): Promise<void> {
    must(await this.db.from(CARE_GRANTS).insert({
      id: grant.id, family_id: grant.familyId, subject_member_id: grant.subjectMemberId, granted_by_member_id: grant.grantedByMemberId,
      link_id: grant.linkId, asker_family_id: grant.askerFamilyId, asker_member_ids: grant.askerMemberIds, topic: grant.topic,
      subject_ref: grant.subjectRef, created_at: grant.createdAt, revoked_at: grant.revokedAt ?? null,
    }), 'save the check-in permission');
  }

  async saveCareGrant(grant: CareGrant): Promise<void> {
    // Only what may change: who may ask, what they call the subject, and the revocation.
    const saved = rows(await this.db.from(CARE_GRANTS).update({
      asker_member_ids: grant.askerMemberIds, subject_ref: grant.subjectRef, revoked_at: grant.revokedAt ?? null,
    }).eq('id', grant.id).eq('family_id', grant.familyId).select('id, family_id'), 'save the check-in permission');
    if (saved.length !== 1 || str(saved[0].family_id) !== grant.familyId) throw new TenantMismatchError();
  }

  async listCareGrants(familyId: string): Promise<CareGrant[]> {
    const found = rows(await this.db.from(CARE_GRANTS).select('*').eq('family_id', familyId).order('created_at').order('id'),
      'read the check-in permissions');
    return this.allOwned(familyId, found).map(careGrantFrom);
  }

  async insertCareRecord(record: CareCheckinRecord): Promise<void> {
    must(await this.db.from(CHECKINS).insert({
      id: record.id, family_id: record.familyId, subject_member_id: record.subjectMemberId, asker_family_id: record.askerFamilyId,
      asker_member_id: record.askerMemberId, topic: record.topic, answer: record.answer, at: record.at,
    }), 'record the check-in');
  }

  async listCareRecords(familyId: string): Promise<CareCheckinRecord[]> {
    const found = rows(await this.db.from(CHECKINS).select('*').eq('family_id', familyId).order('at').order('id'), 'read the check-ins');
    return this.allOwned(familyId, found).map(careRecordFrom);
  }

  // notices

  async insertNotice(notice: KinNotice): Promise<void> {
    must(await this.db.from(NOTICES).insert({
      id: notice.id, family_id: notice.familyId, to_member_id: notice.toMemberId, body: notice.body, about: notice.about, at: notice.at,
    }), 'record the notice');
  }

  async listNotices(familyId: string, memberId?: string): Promise<KinNotice[]> {
    let query = this.db.from(NOTICES).select('*').eq('family_id', familyId);
    if (memberId) query = query.eq('to_member_id', memberId);
    const found = this.allOwned(familyId, rows(await query.order('at').order('id'), 'read the notices'));
    return found.filter((r) => !memberId || str(r.to_member_id) === memberId).map(noticeFrom);
  }
}

// ── the family's own medicine log ────────────────────────────────────────────

const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * "Has this member taken today's medicine?" from the family's own Medication
 * Tracker (medications, medication_schedules, medication_doses), on the
 * family's calendar day. Reads only that member's medicines in that family,
 * and answers only the word: never a medicine's name, dose or time.
 *
 *   taken     every dose scheduled for the day is logged as taken
 *   not_yet   at least one scheduled dose is not
 *   unknown   no active medicine, nothing scheduled that day, or a read failed
 */
export function supabaseCareSource(db: Db): CareSource {
  return {
    async medicationTakenToday({ familyId, memberId, dayKey }) {
      try {
        return await takenOn(db, familyId, memberId, dayKey);
      } catch {
        return 'unknown';
      }
    },
  };
}

async function takenOn(db: Db, familyId: string, memberId: string, dayKey: string): Promise<'taken' | 'not_yet' | 'unknown'> {
  if (!familyId || !memberId || !DAY_KEY.test(dayKey)) return 'unknown';
  const weekday = new Date(`${dayKey}T00:00:00Z`).getUTCDay();
  if (!Number.isFinite(weekday)) return 'unknown';

  const [family, meds] = await settleAll([
    db.from('families').select('id, timezone').eq('id', familyId).maybeSingle(),
    db.from('medications').select('id, family_id, member_id, is_active').eq('family_id', familyId).eq('member_id', memberId).eq('is_active', true),
  ]);
  if (family.error || meds.error || !family.data) return 'unknown';
  const familyRow = family.data as Row;
  const medRows = (meds.data as Row[] | null) ?? [];
  // A row that is not this member's, in this family, means the read cannot be trusted.
  if (str(familyRow.id) !== familyId) return 'unknown';
  if (medRows.some((m) => str(m.family_id) !== familyId || str(m.member_id) !== memberId || m.is_active !== true)) return 'unknown';
  if (medRows.length === 0) return 'unknown';
  const timezone = str(familyRow.timezone) || 'UTC';
  const medIds = medRows.map((m) => str(m.id));

  const { start, end } = zonedDayBoundsMs(dayKey, timezone);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 'unknown';
  const [schedules, doses] = await settleAll([
    db.from('medication_schedules').select('id, family_id, medication_id, time_of_day, days_of_week, starts_on, ends_on, last_taken_at')
      .eq('family_id', familyId).in('medication_id', medIds),
    db.from('medication_doses').select('family_id, medication_id, schedule_id, scheduled_for, taken_at, status')
      .eq('family_id', familyId).in('medication_id', medIds).eq('status', 'taken')
      .gte('scheduled_for', new Date(start).toISOString()).lt('scheduled_for', new Date(end).toISOString()),
  ]);
  if (schedules.error || doses.error) return 'unknown';
  const scheduleRows = (schedules.data as Row[] | null) ?? [];
  const doseRows = (doses.data as Row[] | null) ?? [];
  const mine = new Set(medIds);
  if (scheduleRows.some((s) => str(s.family_id) !== familyId || !mine.has(str(s.medication_id)))) return 'unknown';
  if (doseRows.some((d) => str(d.family_id) !== familyId || !mine.has(str(d.medication_id)))) return 'unknown';

  const onTheDay = (value: unknown) => typeof value === 'string' && value !== '' && dayKeyInTz(new Date(value), timezone) === dayKey;
  const due = scheduleRows.filter((s) => scheduleCoversDay({
    id: str(s.id), medication_id: str(s.medication_id), time_of_day: str(s.time_of_day),
    days_of_week: Array.isArray(s.days_of_week) ? s.days_of_week.map(int) : [],
    starts_on: str(s.starts_on), ends_on: strOrNull(s.ends_on),
  }, dayKey, weekday));
  if (due.length === 0) return 'unknown';

  // A schedule has one time of day, so one slot a day: a taken dose logged for
  // it on the day, or its last_taken_at on the day, covers it.
  const taken = due.every((s) => onTheDay(s.last_taken_at)
    || doseRows.some((d) => str(d.schedule_id) === str(s.id) && str(d.status) === 'taken' && onTheDay(d.scheduled_for)));
  return taken ? 'taken' : 'not_yet';
}
