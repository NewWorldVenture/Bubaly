import { describe, expect, it } from 'vitest';
import { readIntents, type ChatMember } from '@/lib/messages/bot/intents';
import { decide } from '@/lib/messages/bot/policy';
import { runMemberBots, type ActionRow, type BotStore, type StoredMember, type StoredSetting, type TargetRow } from '@/lib/messages/bot/run';

// Each member's bot listens in the family chat and acts only for its own
// member. These cases are a synthetic household — two parents, a teen and a
// child — talking in New York time on a Thursday morning.

const TZ = 'America/New_York';
const NOW = new Date('2026-12-17T15:00:00Z'); // Thu Dec 17, 10:00 AM in New York
const fam = 'f0000000-0000-4000-8000-000000000001';
const members: StoredMember[] = [
  { id: 'm-parent-a', user_id: 'u-parent-a', display_name: 'Alex Rivera', role: 'parent', is_active: true },
  { id: 'm-parent-b', user_id: 'u-parent-b', display_name: 'Sam Rivera', role: 'parent', is_active: true },
  { id: 'm-teen', user_id: 'u-teen', display_name: 'Riley', role: 'teen', is_active: true },
  { id: 'm-child', user_id: 'u-child', display_name: 'Leo', role: 'child', is_active: true },
];
const chat: ChatMember[] = members.map((m) => ({ id: m.id, userId: m.user_id, name: m.display_name, role: m.role as ChatMember['role'] }));
const by = (id: string) => chat.find((m) => m.id === id)!;
const read = (text: string, sender = 'm-parent-a') => readIntents({ text, sender: by(sender), members: chat, now: NOW, timeZone: TZ });
const ny = (iso: string) => new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(iso));

describe('reading the family chat', () => {
  it('puts a named member\'s event on that member\'s calendar, in family time', () => {
    const [event] = read('Leo has soccer practice Saturday at 9am');
    expect(event.kind).toBe('calendar_event');
    expect(event.forMemberId).toBe('m-child');
    expect(ny(event.startsAt!)).toBe('Sat 9:00 AM');
    expect(event.title.toLowerCase()).toContain('soccer practice');
    expect(event.title.toLowerCase()).not.toContain('saturday');
  });

  it('reads "at 5" as the afternoon and "tomorrow" from the family\'s own day', () => {
    const [event] = read('Dentist appointment tomorrow at 4');
    expect(event.forMemberId).toBe('m-parent-a');
    expect(ny(event.startsAt!)).toBe('Fri 4:00 PM');
  });

  it('never turns a question into an event', () => {
    expect(read('Is practice at 5 on Saturday?')).toEqual([]);
    expect(read('what time is the dentist tomorrow?')).toEqual([]);
  });

  it('stays quiet on ordinary talk', () => {
    expect(read('love you all, see you tonight')).toEqual([]);
    expect(read('haha that movie was great')).toEqual([]);
    expect(read('')).toEqual([]);
  });

  it('adds groceries once, by the writer\'s bot, to the shared list', () => {
    const items = read('We\'re out of milk, eggs and bread');
    expect(items.map((i) => i.title)).toEqual(['Milk', 'Eggs', 'Bread']);
    expect(items.every((i) => i.kind === 'grocery_item' && i.forMemberId === 'm-parent-a')).toBe(true);
  });

  it('gives a child a chore, and an adult a reminder, for the same kind of ask', () => {
    const [chore] = read('Leo, can you take out the trash before dinner?');
    expect(chore).toMatchObject({ kind: 'chore', forMemberId: 'm-child' });
    const [reminder] = read('Sam please pick up Leo from school at 3:15');
    expect(reminder).toMatchObject({ kind: 'reminder', forMemberId: 'm-parent-b' });
    expect(ny(reminder.dueAt!)).toBe('Thu 3:15 PM');
  });

  it('sets "remind me" for the writer, next morning at 9 when no time is given', () => {
    const [r] = read('remind me to call the plumber', 'm-parent-b');
    expect(r).toMatchObject({ kind: 'reminder', forMemberId: 'm-parent-b', title: 'Call the plumber' });
    expect(ny(r.dueAt!)).toBe('Fri 9:00 AM');
  });

  it('flags spending and sharing health details outside the family', () => {
    expect(read('Can you order the new cleats for Leo, $65 on the team site')[0]).toMatchObject({ kind: 'purchase', forMemberId: 'm-child', amountCents: 6500 });
    expect(read('Send Riley\'s allergy info to the coach')[0]).toMatchObject({ kind: 'share', forMemberId: 'm-teen' });
  });

  it('reads one message into one item per thing, never two for the same thing', () => {
    const intents = read('Leo has piano lesson Tuesday at 4. Leo has piano lesson Tuesday at 4.');
    expect(intents).toHaveLength(1);
  });
});

describe('what a bot may do alone', () => {
  const event = { kind: 'calendar_event', forMemberId: 'm-child', forWholeFamily: false, title: 'X', dedupeKey: 'k', evidence: 'e' } as const;
  it('acts on a parent\'s say-so for a child, asks a parent when a sibling adds to a child\'s calendar', () => {
    expect(decide(event, by('m-child'), by('m-parent-a')).outcome).toBe('act');
    expect(decide(event, by('m-child'), by('m-teen')).outcome).toBe('approve');
  });
  it('always asks a parent before spending or sharing health details', () => {
    expect(decide({ ...event, kind: 'purchase' }, by('m-parent-a'), by('m-parent-a')).outcome).toBe('approve');
    expect(decide({ ...event, kind: 'share' }, by('m-teen'), by('m-parent-a')).outcome).toBe('approve');
  });
  it('lets anyone add groceries and set reminders', () => {
    expect(decide({ ...event, kind: 'grocery_item' }, by('m-child'), by('m-child')).outcome).toBe('act');
    expect(decide({ ...event, kind: 'reminder' }, by('m-teen'), by('m-teen')).outcome).toBe('act');
  });
});

// ── the whole loop, against an in-memory store ───────────────────────────────

function memoryStore(opts: { participants?: string[]; familyChat?: boolean; settings?: StoredSetting[] } = {}) {
  const messages = new Map<string, { id: string; family_id: string; conversation_id: string; sender_id: string | null; content: string | null; kind: string; deleted_at: string | null; created_at: string; reply_to_id?: string; bot_member_id?: string }>();
  const actions: (ActionRow & { id: string; [k: string]: unknown })[] = [];
  const targets: TargetRow[] = [];
  const approvals: Record<string, unknown>[] = [];
  let n = 0;
  const store: BotStore = {
    async loadMessage(id) { return messages.get(id) ?? null; },
    async loadConversation(id) {
      return { id, family_id: fam, is_family_chat: opts.familyChat ?? true, participant_ids: opts.participants ?? [], member_ids: [], created_by: 'u-parent-a', is_archived: false };
    },
    async loadMembers() { return members; },
    async loadTimeZone() { return TZ; },
    async loadSettings() { return opts.settings ?? []; },
    async claimAction(row) {
      if (actions.some((a) => a.source_message_id === row.source_message_id && a.member_id === row.member_id && a.dedupe_key === row.dedupe_key)) return null;
      const id = `a${++n}`; actions.push({ ...row, id }); return id;
    },
    async createTarget(_f, target) { targets.push(target); return `t${++n}`; },
    async createApproval(row) { approvals.push(row); return `ap${++n}`; },
    async postNote(row) {
      const id = `n${++n}`;
      messages.set(id, { id, family_id: row.family_id, conversation_id: row.conversation_id, sender_id: null, content: row.content, kind: 'bot_note', deleted_at: null, created_at: NOW.toISOString(), reply_to_id: row.reply_to_id, bot_member_id: row.bot_member_id });
      return id;
    },
    async finishAction(id, patch) { Object.assign(actions.find((a) => a.id === id)!, patch); },
  };
  const say = (id: string, sender: string, content: string) => {
    messages.set(id, { id, family_id: fam, conversation_id: 'c1', sender_id: sender, content, kind: 'text', deleted_at: null, created_at: NOW.toISOString() });
    return id;
  };
  const notes = () => [...messages.values()].filter((m) => m.kind === 'bot_note');
  return { store, say, notes, actions, targets, approvals };
}

describe('a family conversation, end to end', () => {
  it('each bot acts for its own member, notes it under the message, and a retry changes nothing', async () => {
    const s = memoryStore();
    const msg = s.say('m1', 'u-parent-a', 'Leo has soccer practice Saturday at 9am. We\'re out of milk.');
    const first = await runMemberBots(s.store, msg, NOW);
    expect(first.map((o) => [o.member_id, o.kind, o.status])).toEqual([
      ['m-child', 'calendar_event', 'done'],
      ['m-parent-a', 'grocery_item', 'done'],
    ]);
    expect(s.targets.map((t) => t.table)).toEqual(['calendar_events', 'grocery_items']);
    expect((s.targets[0].row as { assignee_id: string }).assignee_id).toBe('m-child');
    expect(s.notes().map((n) => [n.bot_member_id, n.reply_to_id])).toEqual([['m-child', 'm1'], ['m-parent-a', 'm1']]);
    expect(s.notes()[0].content).toMatch(/Leo's calendar/);

    const again = await runMemberBots(s.store, msg, NOW);
    expect(again.every((o) => o.status === 'duplicate')).toBe(true);
    expect(s.targets).toHaveLength(2);
    expect(s.notes()).toHaveLength(2);
  });

  it('never answers a bot note, so bots never talk to each other', async () => {
    const s = memoryStore();
    await runMemberBots(s.store, s.say('m1', 'u-parent-a', 'Leo has soccer practice Saturday at 9am'), NOW);
    const note = s.notes()[0];
    expect(await runMemberBots(s.store, note.id, NOW)).toEqual([]);
  });

  it('asks a parent before spending, and does nothing else until then', async () => {
    const s = memoryStore();
    const out = await runMemberBots(s.store, s.say('m1', 'u-teen', 'Can you order my new cleats, $65'), NOW);
    expect(out[0]).toMatchObject({ member_id: 'm-teen', kind: 'purchase', status: 'awaiting_approval' });
    expect(s.targets).toHaveLength(0);
    expect(s.approvals[0]).toMatchObject({ amount_cents: 6500, payload: { source: 'family_chat_bot' } });
    expect(s.notes()[0].content).toMatch(/Nothing happens until then/);
  });

  it('respects a member who muted or turned off their bot in this chat', async () => {
    const muted = memoryStore({ settings: [{ member_id: 'm-child', conversation_id: 'c1', mode: 'muted' }] });
    const m = await runMemberBots(muted.store, muted.say('m1', 'u-parent-a', 'Leo has soccer practice Saturday at 9am'), NOW);
    expect(m[0].status).toBe('done');
    expect(muted.notes()).toHaveLength(0);

    const off = memoryStore({ settings: [{ member_id: 'm-child', conversation_id: null, mode: 'off' }] });
    const o = await runMemberBots(off.store, off.say('m1', 'u-parent-a', 'Leo has soccer practice Saturday at 9am'), NOW);
    expect(o[0].status).toBe('bot_off');
    expect(off.targets).toHaveLength(0);
  });

  it('hands work for someone outside a private chat to the Chief of Staff, not to their bot', async () => {
    const s = memoryStore({ familyChat: false, participants: ['m-parent-a', 'm-parent-b'] });
    const out = await runMemberBots(s.store, s.say('m1', 'u-parent-a', 'Leo has soccer practice Saturday at 9am'), NOW);
    expect(out[0]).toMatchObject({ member_id: 'm-child', kind: 'handoff', status: 'handed_off' });
    expect(s.targets).toHaveLength(0);
    // The note in the private chat comes from the writer's own bot, never Leo's.
    expect(s.notes()[0].bot_member_id).toBe('m-parent-a');
  });

  it('ignores a message from someone not in the conversation', async () => {
    const s = memoryStore({ familyChat: false, participants: ['m-parent-a', 'm-parent-b'] });
    expect(await runMemberBots(s.store, s.say('m1', 'u-teen', 'We\'re out of milk'), NOW)).toEqual([]);
  });
});
