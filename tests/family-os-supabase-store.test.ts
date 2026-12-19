// The Family OS on Supabase-shaped storage (roadmap phase 1).
//
// The same dinner scenario as tests/family-os-dinner-demo.test.ts, but through
// SupabaseFamilyOsStore over the in-memory PostgREST stand-in: the family, its
// members and calendar come from families / family_members / calendar_events,
// and the plan, approval, notices and audit land in the family_os_* tables
// that 20261218150000 creates. The database's own rules for those tables are
// proven against real Postgres by
// docs/audit/family-os-runs-behind-a-family-switch-check.sql.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createInMemorySupabase, type InMemorySupabase, type Row } from './helpers/in-memory-supabase';
import { createChiefOfStaff } from '@/lib/family-os/chief-of-staff';
import { DEMO_FAMILY_ID, DEMO_JOHN_ID, DEMO_SARAH_ID, demoEvents, demoFamily } from '@/lib/family-os/demo';
import { busyFromAvailability, familySlug, SupabaseFamilyOsStore, type CalendarReader } from '@/lib/family-os/supabase-store';
import { decideResponse, parseDecisionBody, parseRequestBody, requestResponse } from '@/lib/family-os/http';
import { TenantMismatchError } from '@/lib/family-os/store';
import type { CalendarAvailabilityOccurrence } from '@/lib/calendar/availability';

vi.mock('server-only', () => ({}));

const NOW = new Date('2026-12-18T14:00:00Z');
const ASK = 'Bubaly, schedule a family dinner next Friday.';
const JOHN_USER = '00000000-0000-4000-8000-0000000000b1';
const SARAH_USER = '00000000-0000-4000-8000-0000000000b2';
const KID_ID = '00000000-0000-4000-8000-00000000a003';
const OTHER_FAMILY = '00000000-0000-4000-8000-00000000f002';
const OTHER_PARENT = '00000000-0000-4000-8000-00000000a009';
const PRIVATE_TITLES = ['Quarterly review prep', 'Call with Mom'];

/** Reads calendar_events directly (one-off events only), the way the availability reader attributes them. */
const tableReader = (db: InMemorySupabase): CalendarReader => async ({ familyId, from, to }) =>
  db.table('calendar_events')
    .filter((e) => e.family_id === familyId && Date.parse(String(e.starts_at)) < Date.parse(to) && Date.parse(String(e.ends_at)) > Date.parse(from))
    .map((e) => ({
      id: String(e.id), title: String(e.title), startsAt: new Date(String(e.starts_at)).toISOString(),
      endsAt: new Date(String(e.ends_at)).toISOString(), ownerMemberId: (e.assignee_id as string | null) ?? null,
    }));

function seed(options: { enabled?: boolean; sarahShares?: boolean; withKid?: boolean } = {}) {
  const db = createInMemorySupabase({
    uniques: { family_os_event_links: [['workflow_id']], family_os_approvals: [['workflow_id']], family_os_member_bots: [['member_id']] },
  });
  const family = demoFamily();
  db.seed('families', [
    { id: DEMO_FAMILY_ID, name: 'The Smith Family', timezone: family.timezone },
    { id: OTHER_FAMILY, name: 'Other House', timezone: 'UTC' },
  ]);
  db.seed('family_os_settings', [
    { family_id: DEMO_FAMILY_ID, enabled: options.enabled ?? true, chief_of_staff_paused: false },
    { family_id: OTHER_FAMILY, enabled: true, chief_of_staff_paused: false },
  ]);
  db.seed('family_members', [
    { id: DEMO_JOHN_ID, family_id: DEMO_FAMILY_ID, user_id: JOHN_USER, display_name: 'John', role: 'parent', is_active: true },
    { id: DEMO_SARAH_ID, family_id: DEMO_FAMILY_ID, user_id: SARAH_USER, display_name: 'Sarah', role: 'adult', is_active: true },
    ...(options.withKid ? [{ id: KID_ID, family_id: DEMO_FAMILY_ID, user_id: null, display_name: 'Leo', role: 'child', is_active: true }] : []),
    { id: OTHER_PARENT, family_id: OTHER_FAMILY, user_id: null, display_name: 'Pat', role: 'parent', is_active: true },
  ]);
  db.seed('family_os_member_bots', [
    { id: '00000000-0000-4000-8000-00000000b001', family_id: DEMO_FAMILY_ID, member_id: DEMO_JOHN_ID, display_name: "John's Bubaly", permission_level: 'draft', paused: false, share_free_busy: true },
    { id: '00000000-0000-4000-8000-00000000b002', family_id: DEMO_FAMILY_ID, member_id: DEMO_SARAH_ID, display_name: "Sarah's Bubaly", permission_level: 'draft', paused: false, share_free_busy: options.sarahShares ?? true },
    { id: '00000000-0000-4000-8000-00000000b009', family_id: OTHER_FAMILY, member_id: OTHER_PARENT, display_name: "Pat's Bubaly", permission_level: 'draft', paused: false, share_free_busy: true },
  ]);
  // The demo's busy week, as rows of the family's real calendar: a member's own
  // events carry them as assignee; the recycling pickup belongs to everyone.
  db.seed('calendar_events', demoEvents(NOW, family).map((e) => ({
    id: e.id, family_id: DEMO_FAMILY_ID, title: e.title, starts_at: e.startsAt, ends_at: e.endsAt, all_day: false,
    recurrence: 'none', assignee_id: e.ownerMemberId, created_by: null,
  })));
  // family_os_audit.id is an identity column in Postgres, so the log reads back
  // in the order it was written. The stand-in mints random ids; number them.
  let auditSeq = 0;
  const from = db.from.bind(db);
  db.from = (table: string) => {
    const query = from(table);
    if (table !== 'family_os_audit') return query;
    const insert = query.insert.bind(query);
    query.insert = ((rows: Row | Row[]) => insert((Array.isArray(rows) ? rows : [rows]).map((r) => ({ ...r, id: ++auditSeq })))) as typeof query.insert;
    return query;
  };
  const store = new SupabaseFamilyOsStore(db as unknown as SupabaseClient, { readCalendar: tableReader(db) });
  let n = 0;
  const id = () => `00000000-0000-4000-9000-${String(++n).padStart(12, '0')}`;
  const chief = createChiefOfStaff({ store, now: () => new Date(), id });
  return { db, store, chief };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

describe('family OS on Supabase storage', () => {
  it('stores the hub trail in family_os_messages and gives a child without a bot one that shares nothing', async () => {
    const { db, chief } = seed({ withKid: true });
    const request = await chief.handleRequest({ familyId: DEMO_FAMILY_ID, requestedBy: KID_ID, text: ASK });
    expect(request.status).toBe('awaiting_approval');
    expect(db.table('family_os_member_bots').find((b) => b.member_id === KID_ID)).toMatchObject({
      family_id: DEMO_FAMILY_ID, display_name: "Leo's Bubaly", permission_level: 'observe', paused: false, share_free_busy: false,
    });
    const rows = db.table('family_os_messages');
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      expect(['member_to_bot', 'bot_to_member', 'bot_to_chief', 'chief_to_bot']).toContain(r.edge);
      expect([DEMO_JOHN_ID, DEMO_SARAH_ID, KID_ID]).toContain(r.member_id);
      expect(r.family_id).toBe(DEMO_FAMILY_ID);
      for (const title of PRIVATE_TITLES) expect(String(r.body)).not.toContain(title);
    }
    expect(rows.filter((r) => r.member_id === KID_ID).map((r) => r.edge)).toEqual(['member_to_bot', 'bot_to_chief', 'chief_to_bot', 'bot_to_member']);
    // Asking twice does not make a second bot.
    await chief.handleRequest({ familyId: DEMO_FAMILY_ID, requestedBy: KID_ID, text: ASK });
    expect(db.table('family_os_member_bots').filter((b) => b.member_id === KID_ID)).toHaveLength(1);
  });

  it('runs the dinner request end to end into the real family calendar and the family_os tables', async () => {
    const { db, store, chief } = seed();
    const request = await chief.handleRequest({ familyId: DEMO_FAMILY_ID, requestedBy: DEMO_SARAH_ID, text: ASK });
    expect(request.status).toBe('awaiting_approval');
    if (request.status !== 'awaiting_approval') return;
    expect(request.approval.options.map((o) => o.label)).toEqual([
      'Friday, December 25, 5:30 PM to 7:00 PM',
      'Friday, December 25, 7:30 PM to 9:00 PM',
    ]);
    // Nothing on the calendar yet; the plan and its approval are stored.
    expect(db.table('calendar_events').some((e) => e.title === 'Family dinner')).toBe(false);
    expect(db.table('family_os_approvals')).toHaveLength(1);
    expect(db.table('family_os_workflows')[0]).toMatchObject({
      family_id: DEMO_FAMILY_ID, requested_by_member_id: DEMO_SARAH_ID, state: 'awaiting_approval',
    });
    expect((db.table('family_os_workflows')[0].attendee_member_ids as string[]).sort()).toEqual([DEMO_JOHN_ID, DEMO_SARAH_ID].sort());

    const decision = await chief.decide({ familyId: DEMO_FAMILY_ID, approvalId: request.approval.id, decidedBy: DEMO_JOHN_ID, decision: 'approve', option: 0 });
    expect(decision.status).toBe('completed');
    if (decision.status !== 'completed') return;
    expect(decision.event).toMatchObject({ title: 'Family dinner', startsAt: '2026-12-25T22:30:00.000Z', endsAt: '2026-12-26T00:00:00.000Z', provider: 'bubaly', ownerMemberId: null });
    expect(decision.message).toBe('Family dinner is on the family calendar for Friday, December 25, 5:30 PM to 7:00 PM. I let John and Sarah know in the app. No email or text went out.');
    expect(decision.message).not.toContain('demo');

    const row = db.table('calendar_events').find((e) => e.id === decision.event.id) as Row;
    // The asker is the event's author, as the calendar's author rule (0339) expects.
    expect(row).toMatchObject({ family_id: DEMO_FAMILY_ID, title: 'Family dinner', assignee_id: null, created_by: SARAH_USER, idempotency_key: `family-os:${decision.workflow.id}` });
    expect(db.table('family_os_event_links')).toEqual([
      expect.objectContaining({ event_id: decision.event.id, family_id: DEMO_FAMILY_ID, workflow_id: decision.workflow.id }),
    ]);
    expect(db.table('family_os_approvals')[0]).toMatchObject({ status: 'approved', decided_by_member_id: DEMO_JOHN_ID, chosen_option: 0 });
    expect(db.table('family_os_approvals')[0].decided_at).toBeTruthy();

    const notices = await store.listNotifications(DEMO_FAMILY_ID, decision.workflow.id);
    expect(notices.map((n) => n.toMemberId).sort()).toEqual([DEMO_JOHN_ID, DEMO_SARAH_ID].sort());
    expect(notices.every((n) => n.delivery === 'recorded' && n.channel === 'in_app')).toBe(true);

    const workflow = await store.getWorkflow(DEMO_FAMILY_ID, decision.workflow.id);
    expect(workflow?.state).toBe('completed');
    expect(workflow?.eventId).toBe(decision.event.id);
    expect(workflow?.steps.map((s) => s.kind)).toEqual([
      'request_received', 'forwarded_by_member_bot', 'requester_authorized', 'request_interpreted', 'availability_requested',
      'availability_received', 'availability_received', 'slots_suggested', 'approval_requested',
      'slot_rechecked', 'approval_decided', 'event_created', 'members_notified', 'workflow_completed',
    ]);
    expect((await store.listAudit(DEMO_FAMILY_ID)).map((a) => a.action))
      .toEqual(['workflow.requested', 'approval.requested', 'approval.approved', 'event.created', 'workflow.completed']);
  });

  it('never writes a private event title into any family OS row', async () => {
    const { db, chief } = seed();
    const request = await chief.handleRequest({ familyId: DEMO_FAMILY_ID, requestedBy: DEMO_SARAH_ID, text: ASK });
    if (request.status !== 'awaiting_approval') throw new Error('expected a proposal');
    await chief.decide({ familyId: DEMO_FAMILY_ID, approvalId: request.approval.id, decidedBy: DEMO_JOHN_ID, decision: 'approve', option: 1 });
    const written = JSON.stringify(['family_os_workflows', 'family_os_approvals', 'family_os_notifications', 'family_os_audit', 'family_os_event_links'].map((t) => db.table(t)));
    for (const title of PRIVATE_TITLES) expect(written).not.toContain(title);
  });

  it('a second approval of the same plan writes nothing more', async () => {
    const { db, chief } = seed();
    const request = await chief.handleRequest({ familyId: DEMO_FAMILY_ID, requestedBy: DEMO_SARAH_ID, text: ASK });
    if (request.status !== 'awaiting_approval') throw new Error('expected a proposal');
    const first = await chief.decide({ familyId: DEMO_FAMILY_ID, approvalId: request.approval.id, decidedBy: DEMO_JOHN_ID, decision: 'approve', option: 0 });
    const again = await chief.decide({ familyId: DEMO_FAMILY_ID, approvalId: request.approval.id, decidedBy: DEMO_SARAH_ID, decision: 'approve', option: 1 });
    expect(first.status).toBe('completed');
    expect(again.status).toBe('completed');
    expect(db.table('calendar_events').filter((e) => e.title === 'Family dinner')).toHaveLength(1);
    expect(db.table('family_os_event_links')).toHaveLength(1);
  });

  it('records a decline and an expiry with when it happened, and adds nothing', async () => {
    const declined = seed();
    const r1 = await declined.chief.handleRequest({ familyId: DEMO_FAMILY_ID, requestedBy: DEMO_SARAH_ID, text: ASK });
    if (r1.status !== 'awaiting_approval') throw new Error('expected a proposal');
    expect((await declined.chief.decide({ familyId: DEMO_FAMILY_ID, approvalId: r1.approval.id, decidedBy: DEMO_JOHN_ID, decision: 'reject' })).status).toBe('rejected');
    expect(declined.db.table('family_os_approvals')[0]).toMatchObject({ status: 'rejected', decided_by_member_id: DEMO_JOHN_ID });

    const expired = seed();
    const r2 = await expired.chief.handleRequest({ familyId: DEMO_FAMILY_ID, requestedBy: DEMO_SARAH_ID, text: ASK });
    if (r2.status !== 'awaiting_approval') throw new Error('expected a proposal');
    vi.setSystemTime(new Date(NOW.getTime() + 49 * 3_600_000));
    expect((await expired.chief.decide({ familyId: DEMO_FAMILY_ID, approvalId: r2.approval.id, decidedBy: DEMO_JOHN_ID, decision: 'approve' })).status).toBe('expired');
    const row = expired.db.table('family_os_approvals')[0];
    expect(row.status).toBe('expired');
    expect(row.decided_at).toBeTruthy();
    for (const db of [declined.db, expired.db]) expect(db.table('calendar_events').some((e) => e.title === 'Family dinner')).toBe(false);
  });

  it('re-checks the real calendar before writing: a new event on the chosen time stops it', async () => {
    const { db, chief } = seed();
    const request = await chief.handleRequest({ familyId: DEMO_FAMILY_ID, requestedBy: DEMO_SARAH_ID, text: ASK });
    if (request.status !== 'awaiting_approval') throw new Error('expected a proposal');
    db.seed('calendar_events', [{ id: '00000000-0000-4000-8000-0000000000e9', family_id: DEMO_FAMILY_ID, title: 'Late meeting',
      starts_at: request.approval.options[0].startsAt, ends_at: request.approval.options[0].endsAt, assignee_id: DEMO_JOHN_ID, recurrence: 'none', all_day: false }]);
    const decision = await chief.decide({ familyId: DEMO_FAMILY_ID, approvalId: request.approval.id, decidedBy: DEMO_JOHN_ID, decision: 'approve', option: 0 });
    expect(decision.status).toBe('slot_taken');
    expect(db.table('calendar_events').some((e) => e.title === 'Family dinner')).toBe(false);
    expect(db.table('family_os_approvals')[0].status).toBe('pending');
  });

  it('treats the family as unknown while its switch is off', async () => {
    const { store, chief } = seed({ enabled: false });
    expect(await store.getFamily(DEMO_FAMILY_ID)).toBeNull();
    await expect(chief.handleRequest({ familyId: DEMO_FAMILY_ID, requestedBy: DEMO_SARAH_ID, text: ASK })).rejects.toThrow('Unknown family');
  });

  it('builds the family from real rows: active members, consent from each bot, no address shown as set up', async () => {
    const { store } = seed({ withKid: true, sarahShares: false });
    const family = await store.getFamily(DEMO_FAMILY_ID);
    expect(family?.slug).toBe('smith');
    expect(family?.members.map((m) => [m.name, m.role, m.shareFreeBusyWithChiefOfStaff])).toEqual([
      ['John', 'parent', true], ['Sarah', 'adult', false], ['Leo', 'child', false],
    ]);
    expect(family?.memberBots).toHaveLength(2);
    for (const identity of [family!.chiefOfStaff.email, family!.chiefOfStaff.phone, ...family!.memberBots.flatMap((b) => [b.email, b.phone])]) {
      expect(identity).toMatchObject({ value: null, status: 'not_set_up' });
    }
  });

  it('leaves out a retired bot, and its old busy-time consent with it', async () => {
    // The rejoin trigger un-retires a member's bot but never blocks the rejoin
    // over it, so an active member can be left holding a retired bot.
    const { db, store } = seed();
    const sarahsBot = db.table('family_os_member_bots').find((b) => b.member_id === DEMO_SARAH_ID)!;
    sarahsBot.retired_at = '2026-12-01T00:00:00.000Z';
    const family = await store.getFamily(DEMO_FAMILY_ID);
    expect(family?.memberBots.map((b) => b.memberId)).toEqual([DEMO_JOHN_ID]);
    expect(family?.members.find((m) => m.id === DEMO_SARAH_ID)?.shareFreeBusyWithChiefOfStaff).toBe(false);
  });

  it('says who has not shared busy time, and still finds times from the rest', async () => {
    const { chief } = seed({ sarahShares: false });
    const request = await chief.handleRequest({ familyId: DEMO_FAMILY_ID, requestedBy: DEMO_JOHN_ID, text: ASK });
    expect(request.status).toBe('awaiting_approval');
    expect(request.message).toContain("Sarah hasn't shared when they're busy");
  });

  it('refuses another family\'s records by id', async () => {
    const { store, chief } = seed();
    const request = await chief.handleRequest({ familyId: DEMO_FAMILY_ID, requestedBy: DEMO_SARAH_ID, text: ASK });
    if (request.status !== 'awaiting_approval') throw new Error('expected a proposal');
    await expect(store.getApproval(OTHER_FAMILY, request.approval.id)).rejects.toBeInstanceOf(TenantMismatchError);
    await expect(store.getWorkflow(OTHER_FAMILY, request.workflow.id)).rejects.toBeInstanceOf(TenantMismatchError);
    const crossed = await chief.decide({ familyId: OTHER_FAMILY, approvalId: request.approval.id, decidedBy: OTHER_PARENT, decision: 'approve' });
    expect(crossed).toEqual({ status: 'error', message: 'That approval was not found.' });
    expect(await store.decideApproval(OTHER_FAMILY, request.approval.id, 'pending', { status: 'rejected' })).toBeNull();
  });

  it('takes the event back out if it cannot record who the event is for', async () => {
    const { db, store } = seed();
    const workflowId = '00000000-0000-4000-9000-0000000000aa';
    await store.insertWorkflow({ id: workflowId, familyId: DEMO_FAMILY_ID, kind: 'schedule_family_event', requestText: 'x', requestedBy: DEMO_SARAH_ID, state: 'received', steps: [] });
    db.seed('family_os_event_links', [{ event_id: 'taken', family_id: DEMO_FAMILY_ID, workflow_id: workflowId, attendee_member_ids: [] }]);
    const event = { id: '00000000-0000-4000-9000-0000000000ab', familyId: DEMO_FAMILY_ID, title: 'Dinner', startsAt: '2026-12-25T22:30:00.000Z',
      endsAt: '2026-12-26T00:00:00.000Z', ownerMemberId: null, attendeeMemberIds: [], visibility: 'shared' as const, provider: 'bubaly' as const, createdByWorkflowId: workflowId };
    await expect(store.insertEvent(event)).rejects.toThrow('record who the event is for');
    expect(db.table('calendar_events').some((e) => e.id === event.id)).toBe(false);
  });
});

describe('family calendar busy time', () => {
  const occurrence = (patch: Partial<CalendarAvailabilityOccurrence> & Record<string, unknown>) => ({
    kind: 'native', occurrenceKey: 'k', title: 'Private thing', occupied: true,
    interval: { start: Date.parse('2026-12-25T20:00:00Z'), end: Date.parse('2026-12-25T21:00:00Z') },
    attribution: { kind: 'member', memberId: DEMO_JOHN_ID }, event: { id: 'ev1' }, ...patch,
  }) as unknown as CalendarAvailabilityOccurrence;

  it('keeps occupied time only, and gives a feed event with no member to the whole family', () => {
    const rows = [
      occurrence({}),
      occurrence({ occupied: false, event: { id: 'free' } as never }),
      occurrence({ kind: 'source', occurrenceKey: 'feed-1', attribution: { kind: 'family', reason: 'source-unmapped' } } as never),
      occurrence({ event: { id: 'outside' } as never, interval: { start: Date.parse('2026-12-26T05:00:00Z'), end: Date.parse('2026-12-26T06:00:00Z') } }),
    ];
    expect(busyFromAvailability(rows, '2026-12-25T17:00:00Z', '2026-12-26T02:00:00Z')).toEqual([
      { id: 'ev1', title: 'Private thing', startsAt: '2026-12-25T20:00:00.000Z', endsAt: '2026-12-25T21:00:00.000Z', ownerMemberId: DEMO_JOHN_ID },
      { id: 'feed-1', title: 'Private thing', startsAt: '2026-12-25T20:00:00.000Z', endsAt: '2026-12-25T21:00:00.000Z', ownerMemberId: null },
    ]);
  });

  it('makes a display slug from the family name', () => {
    expect(familySlug('The Smith Family')).toBe('smith');
    expect(familySlug("O'Neil-Garcia household")).toBe('o-neil-garcia-household');
    expect(familySlug('   ')).toBe('family');
  });
});

describe('family OS routes: input and output', () => {
  it('accepts a short request and refuses an empty or oversized one', () => {
    expect(parseRequestBody({ text: '  Schedule dinner ' })).toEqual({ text: 'Schedule dinner' });
    expect(parseRequestBody({ text: '' })).toBeNull();
    expect(parseRequestBody({ text: 'x'.repeat(2001) })).toBeNull();
    expect(parseRequestBody(null)).toBeNull();
  });

  it('accepts only approve or reject, and an option from 0 to 2', () => {
    expect(parseDecisionBody({ decision: 'approve', option: 1 })).toEqual({ decision: 'approve', option: 1 });
    expect(parseDecisionBody({ decision: 'reject' })).toEqual({ decision: 'reject' });
    expect(parseDecisionBody({ decision: 'approve', option: 3 })).toBeNull();
    expect(parseDecisionBody({ decision: 'approve', option: 0.5 })).toBeNull();
    expect(parseDecisionBody({ decision: 'delete' })).toBeNull();
  });

  it('answers with the message and the offered times, and nothing about anyone\'s busy time', async () => {
    const { chief } = seed();
    const request = await chief.handleRequest({ familyId: DEMO_FAMILY_ID, requestedBy: DEMO_SARAH_ID, text: ASK });
    const body = requestResponse(request);
    expect(body).toMatchObject({ status: 'awaiting_approval', approval: { title: 'Family dinner', options: ['Friday, December 25, 5:30 PM to 7:00 PM', 'Friday, December 25, 7:30 PM to 9:00 PM'] } });
    expect(JSON.stringify(body)).not.toMatch(/steps|busy block|Quarterly|Call with Mom/);
    if (request.status !== 'awaiting_approval') return;
    const decided = decideResponse(await chief.decide({ familyId: DEMO_FAMILY_ID, approvalId: request.approval.id, decidedBy: DEMO_JOHN_ID, decision: 'approve' }));
    expect(decided).toMatchObject({ status: 'completed', event: { title: 'Family dinner', startsAt: '2026-12-25T22:30:00.000Z' } });
  });
});
