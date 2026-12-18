// Linked families on Supabase-shaped storage: SupabaseKinStore and
// supabaseCareSource over the in-memory PostgREST stand-in, against the tables
// of 20261218190000_linked_families_plan_together.sql. The store must behave
// as InMemoryKinStore does (lib/family-os/kin/store.ts): family-scoped reads,
// compare-and-set link updates, a retried message stored once, and a shared
// event whose gift claims and outside guests live in their own tables.
import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createInMemorySupabase, withFaults, type InMemorySupabase } from './helpers/in-memory-supabase';
import { TenantMismatchError } from '@/lib/family-os/store';
import { SupabaseKinStore, supabaseCareSource } from '@/lib/family-os/kin/supabase-store';
import type { CareGrant, KinLink, KinMessage, ReceivedInvite, SharedEvent } from '@/lib/family-os/kin/types';

vi.mock('server-only', () => ({}));

const FAM_A = '00000000-0000-4000-8000-0000000000a1';
const FAM_B = '00000000-0000-4000-8000-0000000000a2';
const FAM_C = '00000000-0000-4000-8000-0000000000a3';
const PARENT_A = '00000000-0000-4000-8000-0000000000b1';
const PARENT_B = '00000000-0000-4000-8000-0000000000b2';
const GRANDPARENT_B = '00000000-0000-4000-8000-0000000000b3';
const KID_A = '00000000-0000-4000-8000-0000000000b4';
const LINK = '00000000-0000-4000-8000-0000000000c1';
const EVENT = '00000000-0000-4000-8000-0000000000d1';
const HASH = (n: number) => String(n).repeat(64).slice(0, 64);
const T = (minute: number) => new Date(Date.UTC(2026, 11, 18, 15, minute)).toISOString();

function setup() {
  const db = createInMemorySupabase({
    uniques: {
      family_os_kin_links: [['code_hash']],
      family_os_kin_grants: [['link_id', 'family_id']],
      family_os_kin_messages: [['id'], ['from_family_id', 'idempotency_key']],
      family_os_shared_event_outside_guests: [['id'], ['token_hash']],
      family_os_shared_event_gift_claims: [['event_id', 'item_id']],
      family_os_received_invites: [['family_id', 'host_family_id', 'event_id']],
    },
  });
  db.seed('families', [
    { id: FAM_A, name: 'Family A', timezone: 'America/New_York' },
    { id: FAM_B, name: 'Family B', timezone: 'UTC' },
    { id: FAM_C, name: 'Family C', timezone: 'UTC' },
  ]);
  return { db, store: new SupabaseKinStore(db as unknown as SupabaseClient) };
}

const pendingLink = (): KinLink => ({
  id: LINK, inviterFamilyId: FAM_A, inviteeFamilyId: null, status: 'pending', codeHash: HASH(1),
  codeExpiresAt: T(59), failedAttempts: 0, createdByMemberId: PARENT_A, createdAt: T(0),
});

async function activeLink(store: SupabaseKinStore) {
  await store.insertLink(pendingLink());
  return store.updateLink(LINK, 'pending', { inviteeFamilyId: FAM_B, status: 'active', acceptedByMemberId: PARENT_B, acceptedAt: T(5) });
}

const message = (n: number, over: Partial<KinMessage> = {}): KinMessage => ({
  id: `00000000-0000-4000-8000-0000000001${String(n).padStart(2, '0')}`, linkId: LINK, fromFamilyId: FAM_A, toFamilyId: FAM_B,
  idempotencyKey: `key-${n}`, sentAt: T(n),
  payload: { kind: 'care.ask', topic: 'medication_taken_today', subjectRef: 'Grandparent', askerRef: PARENT_A },
  ...over,
});

const party = (): SharedEvent => ({
  id: EVENT, hostFamilyId: FAM_A, hostName: 'Family A', title: 'Birthday party', audience: 'everyone', durationMin: 120,
  candidateSlots: [{ startsAt: '2027-01-09T19:00:00.000Z', endsAt: '2027-01-09T21:00:00.000Z', label: 'Saturday 2 PM' }],
  chosenSlot: null, state: 'polling',
  guests: [{ familyId: FAM_B, linkId: LINK, label: 'Family B', pollAnswers: null, rsvp: null }],
  outsideGuests: [
    { id: '00000000-0000-4000-8000-0000000000e1', name: 'Neighbour A', channel: 'email', address: 'neighbour.a@example.test',
      tokenHash: HASH(2), tokenExpiresAt: T(50), rsvp: null, delivery: 'draft' },
    { id: '00000000-0000-4000-8000-0000000000e2', name: 'Coach A', channel: 'sms', address: '+1 555 0100',
      tokenHash: HASH(3), tokenExpiresAt: T(50), rsvp: null, delivery: 'approved' },
  ],
  extras: {
    potluck: [{ id: 'p1', label: 'Salad', taken: true, claimedByFamilyId: FAM_B }],
    gifts: [
      { id: 'g1', label: 'Kite', taken: true, claimedByFamilyId: FAM_B },
      { id: 'g2', label: 'Puzzle', taken: false, claimedByFamilyId: null },
    ],
    carpool: { offers: [{ familyId: FAM_B, seats: 2, area: 'north side' }], requests: [] },
  },
  note: 'Bring a jacket.', answerBy: T(30), rsvpBy: null, createdByMemberId: PARENT_A, createdAt: T(1), remindersSent: [],
});

/** The client, with the family filter on one table dropped: a read that answered rows of another family. */
function leaky(db: InMemorySupabase, table: string, column = 'family_id'): SupabaseClient {
  const from = db.from.bind(db);
  return {
    from(name: string) {
      const query = from(name);
      if (name !== table) return query;
      const eq = query.eq.bind(query);
      query.eq = ((c: string, v: unknown) => (c === column ? query : eq(c, v))) as typeof query.eq;
      return query;
    },
  } as unknown as SupabaseClient;
}

describe('SupabaseKinStore', () => {
  it('stores a link, redeems it by code hash, and updates it only from the expected status', async () => {
    const { db, store } = setup();
    await store.insertLink(pendingLink());
    expect(db.table('family_os_kin_links')[0]).toMatchObject({
      inviter_family_id: FAM_A, invitee_family_id: null, status: 'pending', code_hash: HASH(1), created_by_member_id: PARENT_A,
    });
    expect(await store.getLink(FAM_A, LINK)).toEqual(pendingLink());
    // While pending, only the inviter can see it.
    await expect(store.getLink(FAM_B, LINK)).rejects.toBeInstanceOf(TenantMismatchError);
    expect(await store.findPendingLinkByCodeHash(HASH(1))).toEqual(pendingLink());
    expect(await store.findPendingLinkByCodeHash(HASH(9))).toBeNull();

    const active = await store.updateLink(LINK, 'pending', {
      id: 'ignored', inviterFamilyId: FAM_C, inviteeFamilyId: FAM_B, status: 'active', acceptedByMemberId: PARENT_B, acceptedAt: T(5),
    });
    expect(active).toEqual({ ...pendingLink(), inviteeFamilyId: FAM_B, status: 'active', acceptedByMemberId: PARENT_B, acceptedAt: T(5) });
    // Compare-and-set: a second redemption from "pending" finds nothing to change.
    expect(await store.updateLink(LINK, 'pending', { status: 'expired' })).toBeNull();
    expect(await store.findPendingLinkByCodeHash(HASH(1))).toBeNull();
    expect((await store.getLink(FAM_B, LINK))?.status).toBe('active');
    await expect(store.getLink(FAM_C, LINK)).rejects.toBeInstanceOf(TenantMismatchError);
    expect(await store.getLink(FAM_A, '00000000-0000-4000-8000-0000000000ff')).toBeNull();

    expect((await store.listLinks(FAM_A)).map((l) => l.id)).toEqual([LINK]);
    expect((await store.listLinks(FAM_B)).map((l) => l.id)).toEqual([LINK]);
    expect(await store.listLinks(FAM_C)).toEqual([]);

    const ended = await store.updateLink(LINK, 'active', { status: 'revoked', endedByFamilyId: FAM_B, endedAt: T(20) });
    expect(ended).toMatchObject({ status: 'revoked', endedByFamilyId: FAM_B, endedAt: T(20) });
  });

  it("keeps each side's grant to that side", async () => {
    const { store } = setup();
    await activeLink(store);
    const grant = {
      linkId: LINK, familyId: FAM_A, label: 'Family B', scopes: ['availability' as const], autoAnswerAvailability: false,
      updatedByMemberId: PARENT_A, updatedAt: T(6),
    };
    await store.upsertGrant(grant);
    // The table's updated_at trigger stamps an update with the time of the
    // write, so the stored time is the database's, which here is T(7).
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(T(7)));
    try {
      await store.upsertGrant({ ...grant, scopes: ['availability', 'invites'], updatedAt: T(7) });
    } finally {
      vi.useRealTimers();
    }
    expect(await store.getGrant(FAM_A, LINK)).toEqual({ ...grant, scopes: ['availability', 'invites'], updatedAt: T(7) });
    expect(await store.getGrant(FAM_B, LINK)).toBeNull();
    await expect(store.upsertGrant({ ...grant, familyId: FAM_C })).rejects.toBeInstanceOf(TenantMismatchError);
  });

  it('stores a retried message once and lists by link and strictly after `since`', async () => {
    const { store } = setup();
    await activeLink(store);
    expect(await store.insertMessage(message(1))).toBe(true);
    expect(await store.insertMessage({ ...message(1), id: '00000000-0000-4000-8000-000000000199' })).toBe(false);
    expect(await store.insertMessage(message(2, { fromFamilyId: FAM_B, toFamilyId: FAM_A }))).toBe(true);
    // The same key from the OTHER family is a different message.
    expect(await store.insertMessage(message(3, { idempotencyKey: 'key-2' }))).toBe(true);
    expect(await store.insertMessage(message(4, { linkId: '00000000-0000-4000-8000-0000000000c2', toFamilyId: FAM_C }))).toBe(true);

    expect((await store.listMessages(FAM_A)).map((m) => m.idempotencyKey)).toEqual(['key-1', 'key-2', 'key-2', 'key-4']);
    expect(await store.listMessages(FAM_A, { linkId: LINK })).toHaveLength(3);
    expect((await store.listMessages(FAM_A, { since: T(1) })).map((m) => m.sentAt)).toEqual([T(2), T(3), T(4)]);
    expect((await store.listMessages(FAM_B, { since: T(2), linkId: LINK })).map((m) => m.sentAt)).toEqual([T(3)]);
    expect((await store.listMessages(FAM_C)).map((m) => m.sentAt)).toEqual([T(4)]);
    expect((await store.listMessages(FAM_B))[0]).toEqual(message(1));
  });

  it('splits a shared event into its row, outside guests and gift claims, and puts it back together', async () => {
    const { db, store } = setup();
    await activeLink(store);
    await store.insertSharedEvent(party());

    const row = db.table('family_os_shared_events')[0];
    expect(row).toMatchObject({ host_family_id: FAM_A, created_by_member_id: PARENT_A, title: 'Birthday party' });
    expect(row).not.toHaveProperty('host_name');
    // The host-readable row names no gift claimer; the potluck keeps its own.
    const extras = row.extras as SharedEvent['extras'];
    expect(extras.gifts.map((g) => g.claimedByFamilyId)).toEqual([null, null]);
    expect(extras.potluck[0].claimedByFamilyId).toBe(FAM_B);
    expect(db.table('family_os_shared_event_gift_claims')).toEqual([
      expect.objectContaining({ event_id: EVENT, host_family_id: FAM_A, item_id: 'g1', claimed_by_family_id: FAM_B }),
    ]);
    expect(db.table('family_os_shared_event_outside_guests').map((g) => [g.host_family_id, g.token_hash])).toEqual([
      [FAM_A, HASH(2)], [FAM_A, HASH(3)],
    ]);

    expect(await store.getSharedEvent(FAM_A, EVENT)).toEqual(party());
    expect(await store.findEventByOutsideTokenHash(HASH(3))).toEqual(party());
    expect(await store.findEventByOutsideTokenHash(HASH(8))).toBeNull();

    // Save: one guest goes, one answers, one is added; the kite is released and the puzzle claimed.
    const next = party();
    next.state = 'invited';
    next.chosenSlot = next.candidateSlots[0];
    next.outsideGuests = [
      { ...next.outsideGuests[1], rsvp: { answer: 'yes', adults: 1, kids: 0, names: [], note: '' }, delivery: 'sent' },
      { id: '00000000-0000-4000-8000-0000000000e3', name: 'Friend A', channel: 'email', address: 'friend.a@example.test',
        tokenHash: HASH(4), tokenExpiresAt: T(55), rsvp: null, delivery: 'draft' },
    ];
    next.extras.gifts = [
      { id: 'g1', label: 'Kite', taken: false, claimedByFamilyId: null },
      { id: 'g2', label: 'Puzzle', taken: true, claimedByFamilyId: FAM_B },
    ];
    next.remindersSent = [7];
    await store.saveSharedEvent(next);

    expect(db.table('family_os_shared_event_gift_claims').map((c) => [c.item_id, c.claimed_by_family_id])).toEqual([['g2', FAM_B]]);
    expect(db.table('family_os_shared_event_outside_guests').map((g) => g.token_hash).sort()).toEqual([HASH(3), HASH(4)]);
    expect(await store.getSharedEvent(FAM_A, EVENT)).toEqual(next);
    expect(await store.findEventByOutsideTokenHash(HASH(2))).toBeNull();
    expect(await store.listSharedEvents(FAM_A)).toEqual([next]);
    expect(await store.listSharedEvents(FAM_B)).toEqual([]);
  });

  it("refuses another family's rows", async () => {
    const { db, store } = setup();
    await activeLink(store);
    await store.insertSharedEvent(party());
    await expect(store.getSharedEvent(FAM_B, EVENT)).rejects.toBeInstanceOf(TenantMismatchError);
    await expect(store.saveSharedEvent({ ...party(), hostFamilyId: FAM_B })).rejects.toBeInstanceOf(TenantMismatchError);
    // Nothing of A's event changed hands.
    expect(db.table('family_os_shared_events')[0].host_family_id).toBe(FAM_A);

    const grant: CareGrant = {
      id: '00000000-0000-4000-8000-0000000000f1', familyId: FAM_B, subjectMemberId: GRANDPARENT_B, grantedByMemberId: GRANDPARENT_B,
      linkId: LINK, askerFamilyId: FAM_A, askerMemberIds: [PARENT_A], topic: 'medication_taken_today', subjectRef: 'Grandparent',
      createdAt: T(8),
    };
    await store.insertCareGrant(grant);
    await expect(store.saveCareGrant({ ...grant, familyId: FAM_A, revokedAt: T(9) })).rejects.toBeInstanceOf(TenantMismatchError);
    expect(db.table('family_os_care_grants')[0].revoked_at).toBeNull();

    // A read that answers a row of another family is refused, not passed on.
    await store.insertNotice({ id: '00000000-0000-4000-8000-0000000000f2', familyId: FAM_B, toMemberId: PARENT_B, body: 'Hello', at: T(9), about: LINK });
    const leakyStore = new SupabaseKinStore(leaky(db, 'family_os_kin_notices'));
    await expect(leakyStore.listNotices(FAM_A)).rejects.toBeInstanceOf(TenantMismatchError);
    const leakyGrants = new SupabaseKinStore(leaky(db, 'family_os_care_grants'));
    await expect(leakyGrants.listCareGrants(FAM_A)).rejects.toBeInstanceOf(TenantMismatchError);
  });

  it('lists notices for the family, or for one member', async () => {
    const { store } = setup();
    const notice = (n: number, toMemberId: string, familyId = FAM_A) => ({
      id: `00000000-0000-4000-8000-0000000002${String(n).padStart(2, '0')}`, familyId, toMemberId, body: `Notice ${n}`, at: T(n), about: EVENT,
    });
    await store.insertNotice(notice(1, PARENT_A));
    await store.insertNotice(notice(2, KID_A));
    await store.insertNotice(notice(3, PARENT_A));
    await store.insertNotice(notice(4, PARENT_B, FAM_B));
    expect((await store.listNotices(FAM_A)).map((n) => n.body)).toEqual(['Notice 1', 'Notice 2', 'Notice 3']);
    expect(await store.listNotices(FAM_A, PARENT_A)).toEqual([notice(1, PARENT_A), notice(3, PARENT_A)]);
    expect(await store.listNotices(FAM_A, PARENT_B)).toEqual([]);
  });

  it("keeps a guest family's received invite and care records to that family", async () => {
    const { store } = setup();
    await activeLink(store);
    const invite: ReceivedInvite = {
      id: '00000000-0000-4000-8000-0000000003a1', familyId: FAM_B, linkId: LINK, hostFamilyId: FAM_A, eventId: EVENT,
      title: 'Birthday party', hostLabel: 'Family A', audience: 'kids', slots: party().candidateSlots, slot: null,
      pollAnswers: null, state: 'poll_pending_review', rsvp: null, calendarEventId: null, note: '', extras: null,
    };
    await store.upsertReceivedInvite(invite);
    await store.upsertReceivedInvite({ ...invite, pollAnswers: ['works'], state: 'poll_answered' });
    expect(await store.getReceivedInvite(FAM_B, FAM_A, EVENT)).toEqual({ ...invite, pollAnswers: ['works'], state: 'poll_answered' });
    expect(await store.getReceivedInvite(FAM_C, FAM_A, EVENT)).toBeNull();
    await expect(store.upsertReceivedInvite({ ...invite, id: '00000000-0000-4000-8000-0000000003a2' })).rejects.toThrow();
    expect(await store.listReceivedInvites(FAM_B)).toHaveLength(1);
    expect(await store.listReceivedInvites(FAM_A)).toEqual([]);

    const record = {
      id: '00000000-0000-4000-8000-0000000003b1', familyId: FAM_B, subjectMemberId: GRANDPARENT_B, askerFamilyId: FAM_A,
      askerMemberId: PARENT_A, topic: 'medication_taken_today' as const, answer: 'not_shared' as const, at: T(10),
    };
    await store.insertCareRecord(record);
    expect(await store.listCareRecords(FAM_B)).toEqual([record]);
    expect(await store.listCareRecords(FAM_A)).toEqual([]);
  });
});

describe('supabaseCareSource', () => {
  // Friday 18 December 2026 in New York: 05:00Z on the 18th to 05:00Z on the 19th.
  const DAY = '2026-12-18';
  const MED = '00000000-0000-4000-8000-0000000004a1';
  const OTHER_MED = '00000000-0000-4000-8000-0000000004a2';
  const MORNING = '00000000-0000-4000-8000-0000000004b1';
  const MONDAYS = '00000000-0000-4000-8000-0000000004b2';
  const EVENING = '00000000-0000-4000-8000-0000000004b3';

  function medicineLog() {
    const { db } = setup();
    db.seed('medications', [
      { id: MED, family_id: FAM_A, member_id: PARENT_A, name: 'Medicine A', is_active: true },
      // Someone else's medicine, not taken: never part of Parent A's answer.
      { id: OTHER_MED, family_id: FAM_A, member_id: KID_A, name: 'Medicine B', is_active: true },
    ]);
    db.seed('medication_schedules', [
      { id: MORNING, family_id: FAM_A, medication_id: MED, time_of_day: '08:00:00', days_of_week: [0, 1, 2, 3, 4, 5, 6], starts_on: '2026-12-01', ends_on: null, last_taken_at: null },
      { id: MONDAYS, family_id: FAM_A, medication_id: MED, time_of_day: '20:00:00', days_of_week: [1], starts_on: '2026-12-01', ends_on: null, last_taken_at: null },
      { id: '00000000-0000-4000-8000-0000000004b9', family_id: FAM_A, medication_id: OTHER_MED, time_of_day: '09:00:00', days_of_week: [5], starts_on: '2026-12-01', ends_on: null, last_taken_at: null },
    ]);
    db.seed('medication_doses', [
      // 08:00 in New York.
      { id: '00000000-0000-4000-8000-0000000004c1', family_id: FAM_A, medication_id: MED, schedule_id: MORNING, member_id: PARENT_A, scheduled_for: '2026-12-18T13:00:00.000Z', status: 'taken', taken_at: '2026-12-18T13:05:00.000Z' },
      // The day before does not count.
      { id: '00000000-0000-4000-8000-0000000004c2', family_id: FAM_A, medication_id: MED, schedule_id: MONDAYS, member_id: PARENT_A, scheduled_for: '2026-12-17T13:00:00.000Z', status: 'taken', taken_at: null },
    ]);
    return { db, source: supabaseCareSource(db as unknown as SupabaseClient) };
  }

  it("answers taken when every dose due on the family's day is logged", async () => {
    const { source } = medicineLog();
    expect(await source.medicationTakenToday({ familyId: FAM_A, memberId: PARENT_A, dayKey: DAY })).toBe('taken');
  });

  it('answers not_yet while a dose due that day is still open, and taken once last_taken_at lands on the day', async () => {
    const { db, source } = medicineLog();
    db.seed('medication_schedules', [
      { id: EVENING, family_id: FAM_A, medication_id: MED, time_of_day: '21:00:00', days_of_week: [5], starts_on: '2026-12-01', ends_on: null, last_taken_at: '2026-12-17T02:00:00.000Z' },
    ]);
    expect(await source.medicationTakenToday({ familyId: FAM_A, memberId: PARENT_A, dayKey: DAY })).toBe('not_yet');
    // 21:30 on the 18th in New York is already the 19th in UTC.
    db.table('medication_schedules').find((s) => s.id === EVENING)!.last_taken_at = '2026-12-19T02:30:00.000Z';
    expect(await source.medicationTakenToday({ familyId: FAM_A, memberId: PARENT_A, dayKey: DAY })).toBe('taken');
    // The skipped dose is not a taken one.
    db.table('medication_doses')[0].status = 'skipped';
    expect(await source.medicationTakenToday({ familyId: FAM_A, memberId: PARENT_A, dayKey: DAY })).toBe('not_yet');
  });

  it('answers unknown with no active medicine, nothing due that day, or a failed read', async () => {
    const { db, source } = medicineLog();
    expect(await source.medicationTakenToday({ familyId: FAM_A, memberId: GRANDPARENT_B, dayKey: DAY })).toBe('unknown');
    expect(await source.medicationTakenToday({ familyId: FAM_B, memberId: PARENT_A, dayKey: DAY })).toBe('unknown');
    expect(await source.medicationTakenToday({ familyId: FAM_A, memberId: PARENT_A, dayKey: 'today' })).toBe('unknown');
    // Before the schedules start, nothing is due.
    expect(await source.medicationTakenToday({ familyId: FAM_A, memberId: PARENT_A, dayKey: '2026-11-20' })).toBe('unknown');

    const failing = supabaseCareSource(withFaults(db, (table) => (table === 'medication_doses' ? { message: 'timeout' } : null)) as unknown as SupabaseClient);
    expect(await failing.medicationTakenToday({ familyId: FAM_A, memberId: PARENT_A, dayKey: DAY })).toBe('unknown');

    db.table('medications')[0].is_active = false;
    expect(await source.medicationTakenToday({ familyId: FAM_A, memberId: PARENT_A, dayKey: DAY })).toBe('unknown');
  });

  it("reads only that member's medicines in that family", async () => {
    const { db, source } = medicineLog();
    const before = db.log.length;
    await source.medicationTakenToday({ familyId: FAM_A, memberId: PARENT_A, dayKey: DAY });
    expect(db.log.slice(before).map((l) => l.table).sort()).toEqual(['families', 'medication_doses', 'medication_schedules', 'medications']);
    // A medicine read that answered someone else's row is not trusted.
    const leakySource = supabaseCareSource(leaky(db, 'medications', 'member_id'));
    expect(await leakySource.medicationTakenToday({ familyId: FAM_A, memberId: PARENT_A, dayKey: DAY })).toBe('unknown');
  });
});
