import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/database.types';
import type { ServiceScope } from '@/lib/services/types';
import { createInMemorySupabase, type InMemorySupabase } from './helpers/in-memory-supabase';

const holder = vi.hoisted(() => ({ db: null as unknown, role: 'parent' }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({ createServer: async () => holder.db, createServiceClient: () => holder.db }));
vi.mock('@/lib/supabase/auth', () => ({ requireUserContext: async () => ({
  user: { id: 'requester-user' },
  active: { familyId: 'family-1', role: holder.role, member: { id: 'requester' }, family: { timezone: 'UTC' } },
}) }));
vi.mock('@/lib/i18n/server', () => ({ getTranslations: async () => (key: string) => key }));
vi.mock('@/lib/ai/runs/continue', () => ({ kickRun: vi.fn() }));

import { proposeFrontDeskAction } from '@/app/(app)/dashboard/school/actions';
import { decide, editAndApprove } from '@/lib/services/approvals';
import { gateAiAction } from '@/lib/trust/ai-gate';

let db: InMemorySupabase & SupabaseClient<Database>;
const scope = (): ServiceScope => ({ db, familyId: 'family-1', userId: 'approver-user', memberId: 'approver', role: 'parent', actorKind: 'member', tz: 'UTC' });
const source = () => db.table('family_inbox_messages')[0];

function policy(effect: string, extra = {}) {
  db.seed('trust_policies', [{ id: 'policy', family_id: 'family-1', domain: 'scheduling', capability: 'automate', subject_kind: 'ai', effect, enabled: true, priority: 100, conditions: {}, ...extra }]);
}

async function propose() {
  const result = await proposeFrontDeskAction('message-1');
  expect(result).toMatchObject({ ok: true, outcome: 'pending_approval', approvalId: expect.any(String) });
  if (!result.ok || result.outcome !== 'pending_approval' || !result.approvalId) throw new Error('No approval filed');
  return result.approvalId;
}

/** Inject real PostgREST failures without simulating successful household writes. */
function breakQuery(table: string, operation: 'insert' | 'update' | 'select', throws = false, columns?: string) {
  const from = db.from.bind(db);
  vi.spyOn(db, 'from').mockImplementation(((name: string) => {
    const builder = from(name);
    if (name !== table) return builder;
    const original = builder[operation].bind(builder);
    builder[operation] = ((...args: unknown[]) => {
      if (columns && args[0] !== columns) return (original as (...input: unknown[]) => unknown)(...args);
      if (throws) throw new Error('Connection lost');
      const failure = { data: null, error: { code: '42501', message: 'Write rejected' }, count: null };
      const failed = { select: () => failed, eq: () => failed, order: () => failed,
        maybeSingle: async () => failure, single: async () => failure,
        then: (resolve: (value: unknown) => unknown) => resolve(failure) };
      return failed;
    }) as never;
    return builder;
  }) as typeof db.from);
}

/** Keep PostgREST's total count while imposing a smaller per-response cap. */
function capTable(table: string, cap: number) {
  const from = db.from.bind(db);
  vi.spyOn(db, 'from').mockImplementation(((name: string) => {
    const builder = from(name);
    if (name !== table) return builder;
    const original = builder.then.bind(builder);
    Object.assign(builder, { then: (resolve: (reply: unknown) => unknown, reject?: (error: unknown) => unknown) => original(
      reply => resolve({ ...reply, data: Array.isArray(reply.data) ? reply.data.slice(0, cap) : reply.data }), reject,
    ) });
    return builder;
  }) as typeof db.from);
}

beforeEach(() => {
  vi.restoreAllMocks();
  holder.role = 'parent';
  db = createInMemorySupabase<SupabaseClient<Database>>({
    defaults: {
      approval_requests: { approvals: [], expires_at: null, run_id: null, plan_step_id: null, plan_step_ids: [], payload_kind: null, request_id: null },
      grocery_items: { is_checked: false },
    },
    uniques: { ai_tool_calls: [['family_id', 'idempotency_key']] },
  });
  holder.db = db;
  db.seed('family_ai_settings', [{ family_id: 'family-1', enabled: true, behavior: 'execute' }]);
  db.seed('family_members', [
    { id: 'requester', family_id: 'family-1', user_id: 'requester-user', role: 'parent', display_name: 'Alex', is_active: true },
    { id: 'approver', family_id: 'family-1', user_id: 'approver-user', role: 'parent', display_name: 'Sam', is_active: true },
  ]);
  db.seed('family_inbox_messages', [{ id: 'message-1', family_id: 'family-1', subject: 'School permission slip', body: 'Please sign and return the school permission slip by September 15, 2026.', ai_handled: false, status: 'new' }]);
});

describe('school proposals always wait for review', () => {
  function seedChildren() {
    db.table('family_members').splice(0);
    db.seed('family_members', [
      { id: 'requester', family_id: 'family-1', user_id: 'requester-user', role: 'parent', display_name: 'Alex Parent', is_active: true, created_at: '2026-01-01' },
      { id: 'child-a', family_id: 'family-1', role: 'child', display_name: 'Ava Hughen', is_active: true, created_at: '2026-01-02' },
      { id: 'child-b', family_id: 'family-1', role: 'child', display_name: 'Noah Hughen', is_active: true, created_at: '2026-01-03' },
    ]);
    source().body = 'Please return the school permission slip from Mrs Okonkwo.';
  }

  it.each(['members', 'classes', 'teams'])('does not assign a child from an incomplete %s roster', async table => {
    seedChildren();
    const classes = [
      { id: 'first', family_id: 'family-1', member_id: 'child-a', subject: 'M class', teacher: 'Mrs Okonkwo' },
      { id: 'last', family_id: 'family-1', member_id: 'child-b', subject: 'Z class', teacher: 'Mrs Okonkwo' },
    ];
    db.seed('school_classes', table === 'classes' ? [
      ...Array.from({ length: 499 }, (_, n) => ({ id: `filler-${n}`, family_id: 'family-1', member_id: 'child-a', subject: `A class ${n}`, teacher: 'Another Teacher' })),
      ...classes,
    ] : classes);
    if (table === 'members') capTable('family_members', 2);
    if (table === 'teams') {
      source().body = 'Please return the school permission slip from Coach Delgado.';
      db.seed('teams', [
        { id: 'first', family_id: 'family-1', member_id: 'child-a', team_name: 'A team', coach: 'Coach Delgado', is_active: true },
        { id: 'middle', family_id: 'family-1', member_id: 'child-a', team_name: 'B team', coach: 'Other Coach', is_active: true },
        { id: 'last', family_id: 'family-1', member_id: 'child-b', team_name: 'Z team', coach: 'Coach Delgado', is_active: false },
      ]);
      capTable('teams', 2);
    }
    policy('allow');
    await propose();
    const payload = db.table('approval_requests')[0].payload as { args: Record<string, unknown> };
    expect(payload.args).not.toHaveProperty('assignee_id');
    expect(db.table('family_reminders')).toHaveLength(0);
    expect(source().ai_handled).toBe(false);
  });

  it('refuses a roster beyond the complete-read ceiling before opening an approval', async () => {
    seedChildren();
    db.seed('school_classes', Array.from({ length: 2001 }, (_, n) => ({ id: `class-${n}`, family_id: 'family-1', member_id: 'child-a', subject: `Class ${n}`, teacher: 'Mrs Okonkwo' })));
    policy('allow');
    expect(await proposeFrontDeskAction('message-1')).toMatchObject({ ok: false, code: 'db' });
    expect(db.table('approval_requests')).toHaveLength(0);
    expect(source().ai_handled).toBe(false);
  });

  it('retains a child identified by a unique complete roster entry', async () => {
    seedChildren();
    db.seed('school_classes', [{ id: 'only', family_id: 'family-1', member_id: 'child-a', subject: 'Math', teacher: 'Mrs Okonkwo' }]);
    policy('allow');
    await propose();
    expect(db.table('approval_requests')[0]).toMatchObject({ payload: { args: { assignee_id: 'child-a' } } });
  });

  it('holds an explicit allow behind one persisted approval, retaining source and requester', async () => {
    policy('allow');
    const id = await propose();
    expect(await propose()).toBe(id);
    expect(db.table('approval_requests')).toHaveLength(1);
    expect(db.table('approval_requests')[0]).toMatchObject({
      status: 'pending', requested_by_member_id: 'requester', agent: 'School & Sports desk',
      payload: { name: 'create_reminder', source: { kind: 'school_front_desk', message_id: 'message-1' } },
    });
    expect(db.table('family_reminders')).toHaveLength(0);
    expect(db.table('ai_tool_calls')).toHaveLength(0);
    expect(source()).toMatchObject({ ai_handled: false, status: 'new' });
  });

  it('keeps automatic execution available to other surfaces without the explicit review option', async () => {
    policy('allow');
    expect(await gateAiAction(db, 'family-1', { toolName: 'create_reminder', domain: 'scheduling', actorId: 'other', actorRole: 'parent', agent: 'Other', title: 'Reminder', payload: { name: 'create_reminder', args: { title: 'A' } } })).toEqual({ effect: 'allow' });
    expect(db.table('approval_requests')).toHaveLength(0);
  });

  it.each(['switch_off', 'deny', 'child'] as const)('preserves the %s refusal', async (reason) => {
    if (reason === 'switch_off') db.table('family_ai_settings')[0].enabled = false;
    if (reason === 'deny') policy('deny');
    if (reason === 'child') holder.role = 'child';
    expect(await proposeFrontDeskAction('message-1')).toMatchObject({ ok: false, code: 'denied' });
    expect(db.table('approval_requests')).toHaveLength(0);
    expect(db.table('family_reminders')).toHaveLength(0);
  });

  it('reports an approval insert failure without running or marking anything', async () => {
    policy('allow');
    breakQuery('approval_requests', 'insert');
    expect(await proposeFrontDeskAction('message-1')).toMatchObject({ ok: false, code: 'approval_failed', error: 'schoolDesk.approvalNotRecorded' });
    expect(db.table('family_reminders')).toHaveLength(0);
    expect(source().ai_handled).toBe(false);
  });

  it('refuses another family’s message before proposing', async () => {
    source().family_id = 'other-family';
    expect(await proposeFrontDeskAction('message-1')).toMatchObject({ ok: false });
    expect(db.table('approval_requests')).toHaveLength(0);
  });
});

describe('approved school source completion uses persisted execution', () => {
  it.each([false, true])('repairs a failed handled stamp on Propose without another action (edited: %s)', async (edited) => {
    const id = await propose();
    breakQuery('family_inbox_messages', 'update');
    const result = edited
      ? await editAndApprove(scope(), id, { title: 'Return the corrected form' })
      : await decide(scope(), id, 'approved');
    expect(result.ok).toBe(true);
    expect(source().ai_handled).toBe(false);
    expect(db.table('family_reminders')).toHaveLength(1);

    // A retry while bookkeeping is still unavailable cannot offer another approval.
    expect(await proposeFrontDeskAction('message-1')).toMatchObject({ ok: false, code: 'previous_proposal' });
    expect(db.table('approval_requests')).toHaveLength(1);
    vi.restoreAllMocks();
    expect(await proposeFrontDeskAction('message-1')).toEqual({ ok: true, outcome: 'handled' });
    expect(source()).toMatchObject({ ai_handled: true, status: 'archived' });
    expect(db.table('approval_requests')).toHaveLength(1);
    expect(db.table('ai_tool_calls')).toHaveLength(1);
    expect(db.table('family_reminders')).toHaveLength(1);
    if (edited) expect(db.table('family_reminders')[0].title).toBe('Return the corrected form');
  });

  it('fails closed if earlier proposals cannot be read', async () => {
    breakQuery('approval_requests', 'select');
    expect(await proposeFrontDeskAction('message-1')).toMatchObject({ ok: false, code: 'previous_proposal' });
    expect(db.table('approval_requests')).toHaveLength(0);
  });

  it.each([
    ['gear', 'Soccer equipment', 'Soccer practice: please bring cleats, shin guards and a water bottle.', 'groceries.addItems', 'grocery_items'],
    ['schedule', 'School schedule change', 'The school field trip is rescheduled to September 16, 2026 at 4pm.', 'calendar.createEvent', 'calendar_events'],
  ])('keeps %s proposals pending until their real tool succeeds', async (_kind, subject, body, toolName, table) => {
    Object.assign(source(), { subject, body });
    const id = await propose();
    expect(db.table(table)).toHaveLength(0);
    expect(source().ai_handled).toBe(false);
    expect(await decide(scope(), id, 'approved')).toMatchObject({ ok: true, data: { executed: true } });
    expect(db.table(table).length).toBeGreaterThan(0);
    expect(db.table('ai_tool_calls')[0]).toMatchObject({ state: 'succeeded', tool_name: toolName });
    expect(source()).toMatchObject({ ai_handled: true, status: 'archived' });
  });

  describe('an explicit school pickup move', () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const makeRow = (over: Record<string, unknown> = {}) => ({
      id, family_id: 'family-1', title: 'School pickup', category: 'school', assignee_id: 'child-a',
      starts_at: '2027-01-15T15:15:00.000Z', ends_at: '2027-01-15T15:45:00.000Z',
      updated_at: '2027-01-01T12:00:00.000Z', all_day: false, recurrence: 'none', recurrence_until: null,
      feed_id: null, external_uid: null, location: null, ...over,
    });
    beforeEach(() => {
      db.seed('family_members', [{ id: 'child-a', family_id: 'family-1', role: 'child', display_name: 'Riley Example', is_active: true }]);
      Object.assign(source(), { subject: 'School pickup change', body: 'School pickup for Riley Example on January 15, 2027 moved from 3:15 PM to 2:30 PM.' });
    });

    it('moves only the existing event after review, with its duration and source receipt', async () => {
      db.seed('calendar_events', [makeRow(), makeRow({ id: 'other', family_id: 'another-family' })]);
      const approvalId = await propose();
      expect(db.table('approval_requests')[0]).toMatchObject({
        status: 'pending', requested_by_member_id: 'requester',
        payload: { name: 'calendar.rescheduleEvent', args: { event_id: id, starts_at: expect.stringContaining('T14:30:00') } },
      });
      expect(db.table('calendar_events')[0].starts_at).toBe('2027-01-15T15:15:00.000Z');
      expect(db.table('ai_tool_calls')).toHaveLength(0);
      expect(await decide(scope(), approvalId, 'approved')).toMatchObject({ ok: true, data: { executed: true } });
      expect(db.table('calendar_events')).toHaveLength(2);
      expect(Date.parse(String(db.table('calendar_events')[0].starts_at))).toBe(Date.parse('2027-01-15T14:30:00Z'));
      expect(Date.parse(String(db.table('calendar_events')[0].ends_at))).toBe(Date.parse('2027-01-15T15:00:00Z'));
      expect(db.table('calendar_events')[1].starts_at).toBe('2027-01-15T15:15:00.000Z');
      expect(db.table('ai_tool_calls')[0]).toMatchObject({ state: 'succeeded', tool_name: 'calendar.rescheduleEvent' });
      expect(source()).toMatchObject({ ai_handled: true, status: 'archived' });
      expect(await decide(scope(), approvalId, 'approved')).toMatchObject({ ok: false });
      expect(db.table('ai_tool_calls')).toHaveLength(1);
    });
    it('leaves the original message pending when another edit changed the accepted snapshot', async () => {
      db.seed('calendar_events', [makeRow()]);
      const approvalId = await propose();
      Object.assign(db.table('calendar_events')[0], { updated_at: '2027-01-01T13:00:00.000Z' });
      await decide(scope(), approvalId, 'approved');
      expect(db.table('calendar_events')).toHaveLength(1);
      expect(db.table('calendar_events')[0].starts_at).toBe('2027-01-15T15:15:00.000Z');
      expect(source().ai_handled).toBe(false);
    });
    it.each([
      'School pickup for Riley Example on January 15, 2027 moved from 3:15 PM to 2:30.',
      'School pickup for Riley Example moved from 3:15 PM to 2:30 PM.',
      'School pickup for Riley Example on January 15, 2027 changed; the fundraiser moved to 2:30 PM.',
      'School pickup for Riley Example moved from January 14, 2027 at 3:15 PM to January 15, 2027 at 2:30 PM.',
      'School pickup for Riley Example on January 15, 2027 was canceled.',
    ])('holds an ambiguous change for manual review: %s', async (body) => {
      db.seed('calendar_events', [makeRow()]);
      Object.assign(source(), { body });
      expect(await proposeFrontDeskAction('message-1')).toMatchObject({ ok: false, code: 'unclassified' });
      expect(db.table('approval_requests')).toHaveLength(0);
      expect(source().ai_handled).toBe(false);
    });
    it.each([
      ['no match', []], ['duplicate', [makeRow(), makeRow({ id: 'other' })]],
      ['recurring', [makeRow({ recurrence: 'weekly' })]], ['imported', [makeRow({ external_uid: 'feed-1' })]],
    ])('does not propose a calendar write for %s', async (_case, events) => {
      db.seed('calendar_events', events);
      expect(await proposeFrontDeskAction('message-1')).toMatchObject({ ok: false, code: 'unclassified' });
      expect(db.table('approval_requests')).toHaveLength(0);
      expect(source().ai_handled).toBe(false);
    });
  });

  it('runs the real tool after approval, then archives and marks only its source', async () => {
    policy('allow');
    const id = await propose();
    db.seed('family_inbox_messages', [{ id: 'other', family_id: 'family-1', ai_handled: false, status: 'new' }]);
    expect(await decide(scope(), id, 'approved')).toMatchObject({ ok: true, data: { executed: true } });
    expect(db.table('family_reminders')).toHaveLength(1);
    expect(db.table('family_reminders')[0]).toMatchObject({ created_by: 'requester-user', ai_suggested: true });
    expect(db.table('ai_tool_calls')[0]).toMatchObject({ state: 'succeeded', family_id: 'family-1' });
    expect(source()).toMatchObject({ ai_handled: true, status: 'archived' });
    expect(db.table('family_inbox_messages')[1].ai_handled).toBe(false);
    expect(await decide(scope(), id, 'approved')).toMatchObject({ ok: false });
    expect(db.table('family_reminders')).toHaveLength(1);
  });

  it('retains source attribution when the parent edits the proposed reminder', async () => {
    const id = await propose();
    expect(await editAndApprove(scope(), id, { title: 'Return the signed school form' })).toMatchObject({ ok: true });
    expect(db.table('family_reminders')[0].title).toBe('Return the signed school form');
    expect(source()).toMatchObject({ ai_handled: true, status: 'archived' });
  });

  it('waits for the existing two-parent threshold and retains the requester on the engine approval', async () => {
    policy('require_approval', { approval_model: 'two_parent', required_approvals: 2 });
    const id = await propose();
    expect(db.table('approval_requests')[0].requested_by_member_id).toBe('requester');
    expect(await decide(scope(), id, 'approved')).toMatchObject({ ok: true, data: { status: 'pending', executed: false } });
    expect(source().ai_handled).toBe(false);
    expect(db.table('family_reminders')).toHaveLength(0);
    expect(await decide({ ...scope(), memberId: 'requester', userId: 'requester-user' }, id, 'approved')).toMatchObject({ ok: true, data: { executed: true } });
    expect(source().ai_handled).toBe(true);
  });

  it('leaves rejected work unhandled', async () => {
    const id = await propose();
    expect(await decide(scope(), id, 'rejected')).toMatchObject({ ok: true, data: { executed: false } });
    expect(source().ai_handled).toBe(false);
    expect(db.table('family_reminders')).toHaveLength(0);
    expect(await propose()).not.toBe(id);
  });

  it('leaves a failed tool write unhandled', async () => {
    const id = await propose();
    breakQuery('family_reminders', 'insert');
    expect(await decide(scope(), id, 'approved')).toMatchObject({ ok: false });
    expect(source().ai_handled).toBe(false);
    expect(db.table('family_reminders')).toHaveLength(0);
    vi.restoreAllMocks();
    expect(await proposeFrontDeskAction('message-1')).toMatchObject({ ok: false, code: 'previous_proposal' });
    expect(db.table('approval_requests')).toHaveLength(1);
  });

  it.each(['receipt_write', 'receipt_read', 'source_write', 'source_throw', 'verification'] as const)('does not claim handled after %s fails', async (failure) => {
    const id = await propose();
    if (failure === 'receipt_write') breakQuery('ai_tool_calls', 'update');
    if (failure === 'receipt_read') breakQuery('ai_tool_calls', 'select', false, 'id, tool_name');
    if (failure === 'verification') breakQuery('family_reminders', 'select', false, 'id, remind_at, status');
    if (failure === 'source_write' || failure === 'source_throw') breakQuery('family_inbox_messages', 'update', failure === 'source_throw');
    expect(await decide(scope(), id, 'approved')).toMatchObject({ ok: true, data: { executed: true } });
    expect(db.table('family_reminders')).toHaveLength(1);
    expect(source()).toMatchObject({ ai_handled: false, status: 'new' });
    expect(db.table('trust_audit_logs').some((r) => (r.context as Record<string, unknown>)?.inbox_source_handled === false)).toBe(true);
    expect(await decide(scope(), id, 'approved')).toMatchObject({ ok: false });
    expect(db.table('family_reminders')).toHaveLength(1);
  });

  it.each(['member', 'foreign_source', 'other_agent'] as const)('does not trust %s provenance for source bookkeeping', async (kind) => {
    const id = await propose();
    const row = db.table('approval_requests')[0];
    if (kind === 'member') row.requested_by_kind = 'member';
    if (kind === 'foreign_source') source().family_id = 'other-family';
    if (kind === 'other_agent') row.agent = 'Other';
    await decide(scope(), id, 'approved');
    expect(source().ai_handled).toBe(false);
  });
});
