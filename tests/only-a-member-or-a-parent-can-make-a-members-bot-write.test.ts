import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { decide } from '@/lib/messages/bot/policy';
import type { BotIntent, ChatMember } from '@/lib/messages/bot/intents';
import { runMemberBots, type ActionRow, type BotStore, type StoredMember, type TargetRow } from '@/lib/messages/bot/run';

// A member's bot works for its own member. It acts on its member's word or a
// parent's (a parent or adult who manages the family); a sibling's request for
// someone else waits for a parent's yes, and a guest or caregiver never moves
// another member's bot at all. Synthetic household, New York time.

const TZ = 'America/New_York';
const NOW = new Date('2026-12-17T15:00:00Z'); // Thu Dec 17, 10:00 AM in New York
const fam = 'f0000000-0000-4000-8000-000000000002';
const members: StoredMember[] = [
  { id: 'm-parent', user_id: 'u-parent', display_name: 'Alex Rivera', role: 'parent', is_active: true },
  { id: 'm-adult', user_id: 'u-adult', display_name: 'Sam Rivera', role: 'adult', is_active: true },
  { id: 'm-teen', user_id: 'u-teen', display_name: 'Riley', role: 'teen', is_active: true },
  { id: 'm-child', user_id: 'u-child', display_name: 'Leo', role: 'child', is_active: true },
  { id: 'm-guest', user_id: 'u-guest', display_name: 'Morgan', role: 'guest', is_active: true },
  { id: 'm-sitter', user_id: 'u-sitter', display_name: 'Jordan', role: 'caregiver', is_active: true },
];
const chat: ChatMember[] = members.map((m) => ({ id: m.id, userId: m.user_id, name: m.display_name, role: m.role as ChatMember['role'] }));
const by = (id: string) => chat.find((m) => m.id === id)!;

function store() {
  const messages = new Map<string, { id: string; family_id: string; conversation_id: string; sender_id: string | null; content: string | null; kind: string; deleted_at: string | null; created_at: string }>();
  const actions: (ActionRow & { id: string })[] = [];
  const targets: TargetRow[] = [];
  const approvals: Record<string, unknown>[] = [];
  let n = 0;
  const s: BotStore = {
    async loadMessage(id) { return messages.get(id) ?? null; },
    async loadConversation(id) {
      return { id, family_id: fam, is_family_chat: true, participant_ids: [], member_ids: [], created_by: 'u-parent', is_archived: false };
    },
    async loadMembers() { return members; },
    async loadTimeZone() { return TZ; },
    async loadSettings() { return []; },
    async claimAction(row) { const id = `a${++n}`; actions.push({ ...row, id }); return id; },
    async createTarget(_f, target) { targets.push(target); return `t${++n}`; },
    async createApproval(row) { approvals.push(row); return `ap${++n}`; },
    async postNote() { return `n${++n}`; },
    async finishAction(id, patch) { Object.assign(actions.find((a) => a.id === id)!, patch); },
  };
  const run = (senderUserId: string, content: string) => {
    const id = `msg${++n}`;
    messages.set(id, { id, family_id: fam, conversation_id: 'c1', sender_id: senderUserId, content, kind: 'text', deleted_at: null, created_at: NOW.toISOString() });
    return runMemberBots(s, id, NOW);
  };
  return { run, actions, targets, approvals };
}

const LEOS_EVENT = 'Leo has soccer practice Saturday at 9am';
const ALEXS_EVENT = 'Alex has a dentist appointment Tuesday at 4pm';
const SAMS_REMINDER = 'Sam please pick up Leo from school at 3:15';

describe('who can make a member\'s bot write', () => {
  it('a guest\'s message can\'t make another member\'s bot write anything', async () => {
    for (const text of [LEOS_EVENT, ALEXS_EVENT, SAMS_REMINDER, 'Can you order the new cleats for Leo, $65 on the team site']) {
      const s = store();
      expect(await s.run('u-guest', text)).toEqual([]);
      expect(s.targets).toEqual([]);
      expect(s.approvals).toEqual([]);
      expect(s.actions).toEqual([]);
    }
  });

  it('a caregiver\'s message can\'t make another member\'s bot write anything either', async () => {
    for (const text of [LEOS_EVENT, ALEXS_EVENT, SAMS_REMINDER]) {
      const s = store();
      expect(await s.run('u-sitter', text)).toEqual([]);
      expect(s.targets).toEqual([]);
      expect(s.approvals).toEqual([]);
      expect(s.actions).toEqual([]);
    }
  });

  it('a sibling can\'t make another member\'s bot write: it waits for a parent, or does nothing', async () => {
    const event = store();
    const [out] = await event.run('u-teen', ALEXS_EVENT);
    expect(out).toMatchObject({ member_id: 'm-parent', kind: 'calendar_event', status: 'awaiting_approval' });
    expect(event.targets).toEqual([]);
    expect(event.approvals).toHaveLength(1);

    const reminder = store();
    expect(await reminder.run('u-teen', SAMS_REMINDER)).toEqual([]);
    expect(reminder.targets).toEqual([]);
    expect(reminder.approvals).toEqual([]);

    const kid = store();
    expect((await kid.run('u-teen', LEOS_EVENT))[0]).toMatchObject({ member_id: 'm-child', status: 'awaiting_approval' });
    expect(kid.targets).toEqual([]);
  });

  it('the member themselves can have their own bot write', async () => {
    const s = store();
    const [out] = await s.run('u-adult', 'remind me to call the plumber');
    expect(out).toMatchObject({ member_id: 'm-adult', kind: 'reminder', status: 'done' });
    expect(s.targets).toHaveLength(1);
    expect((s.targets[0].row as { created_by: string }).created_by).toBe('u-adult');
  });

  it('a parent or adult can have another member\'s bot write for that member', async () => {
    const fromParent = store();
    expect((await fromParent.run('u-parent', LEOS_EVENT))[0]).toMatchObject({ member_id: 'm-child', status: 'done' });
    expect(fromParent.targets.map((t) => t.table)).toEqual(['calendar_events']);

    const fromAdult = store();
    expect((await fromAdult.run('u-adult', ALEXS_EVENT))[0]).toMatchObject({ member_id: 'm-parent', status: 'done' });
    expect(fromAdult.targets.map((t) => t.table)).toEqual(['calendar_events']);
  });
});

describe('the policy looks at the writer as well as the member', () => {
  const intent = (kind: BotIntent['kind']): BotIntent => ({ kind, forMemberId: 'm-parent', forWholeFamily: false, title: 'X', dedupeKey: 'k', evidence: 'e' });

  it('skips every kind of request a guest or caregiver makes for someone else', () => {
    for (const kind of ['calendar_event', 'reminder', 'chore', 'grocery_item', 'purchase', 'share'] as const) {
      expect(decide(intent(kind), by('m-parent'), by('m-guest')).outcome).toBe('skip');
      expect(decide(intent(kind), by('m-child'), by('m-sitter')).outcome).toBe('skip');
    }
  });

  it('never lets a sibling\'s word act alone for someone else', () => {
    for (const kind of ['calendar_event', 'reminder', 'chore', 'grocery_item', 'purchase', 'share'] as const) {
      expect(decide(intent(kind), by('m-parent'), by('m-teen')).outcome).not.toBe('act');
      expect(decide(intent(kind), by('m-teen'), by('m-child')).outcome).not.toBe('act');
    }
  });

  it('acts on the member\'s own word and on a parent\'s or adult\'s', () => {
    expect(decide(intent('reminder'), by('m-teen'), by('m-teen')).outcome).toBe('act');
    expect(decide(intent('reminder'), by('m-sitter'), by('m-sitter')).outcome).toBe('act');
    expect(decide(intent('reminder'), by('m-teen'), by('m-parent')).outcome).toBe('act');
    expect(decide(intent('calendar_event'), by('m-child'), by('m-adult')).outcome).toBe('act');
  });
});

describe('undoing a bot\'s action', () => {
  const dir = join(process.cwd(), 'supabase/migrations');
  const latest = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()
    .filter((f) => readFileSync(join(dir, f), 'utf8').includes('create or replace function public.undo_family_chat_bot_action')).pop()!;
  const sql = readFileSync(join(dir, latest), 'utf8');
  const body = sql.slice(sql.indexOf('create or replace function public.undo_family_chat_bot_action'));

  it('is limited to the action\'s own member or a parent; the writer only withdraws a request still waiting', () => {
    expect(latest).not.toBe('20261218230100_a_members_bot_listens_in_the_family_chat.sql');
    expect(body).toMatch(/security definer set search_path = ''/);
    expect(body).toMatch(/owner_user is not distinct from auth\.uid\(\) or public\.can_manage_family\(a\.family_id\)/);
    expect(body).not.toMatch(/src\.sender_id = auth\.uid\(\) or/);
    expect(body).toMatch(/src\.sender_id is not distinct from auth\.uid\(\) and a\.status = 'awaiting_approval'/);
  });
});
