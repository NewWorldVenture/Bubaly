// Emma (8) chats with her own bot while Maya babysits. The bot server cannot
// read the family's database, so the app decides what it may know: Maya's
// first name, that she is the babysitter and until when, and nothing else. A
// code word Emma heard is checked here and never reaches the bot; a worry
// about Maya goes to the parents (never to Maya), and the bot is told so.
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import en from '@/lib/i18n/messages/en-US.json';
import {
  codeWordInMessage, endsAtInZone, KID_BOT_HELPER_EN, kidBotFactsForBot, helpersLookingAfter, planKidTurn,
} from '@/lib/helpers/kid-bot';
import type { HelperPassRow } from '@/lib/helpers/pass';

const EMMA = '11111111-1111-4111-8111-111111111111';
const NATE = '22222222-2222-4222-8222-222222222222';
const FAMILY = '33333333-3333-4333-8333-333333333333';
// 6 PM to 11 PM in New York; 7 PM is mid-evening.
const sevenPm = new Date('2026-12-19T00:00:00Z');
const maya: HelperPassRow = {
  id: 'pass-maya', family_id: FAMILY, template: 'babysitter', helper_name: 'Maya Lopez',
  covered_member_ids: [EMMA], sections: ['children'], starts_at: '2026-12-18T23:00:00Z', ends_at: '2026-12-19T04:00:00Z',
  code_word: 'Pineapple', parent_note: 'Bed by 8', revoked_at: null, ended_by_helper_at: null,
};

// ── the route's collaborators, faked at their module boundaries ─────────────
const state = vi.hoisted(() => ({
  role: 'child' as string,
  passes: [] as unknown[],
  passFilters: [] as [string, unknown][],
  events: [] as Record<string, unknown>[],
  notices: [] as Record<string, unknown>[],
  chats: [] as Record<string, unknown>[],
  chatFails: [] as boolean[],
}));

vi.mock('@/lib/supabase/auth', () => ({
  getUserContext: async () => ({
    user: { id: 'u-emma', email: 'emma@synthetic.test' },
    memberships: [],
    active: {
      familyId: '33333333-3333-4333-8333-333333333333',
      role: state.role,
      family: { id: '33333333-3333-4333-8333-333333333333', timezone: 'America/New_York' },
      member: { id: '11111111-1111-4111-8111-111111111111', display_name: 'Emma Smith' },
    },
  }),
}));
vi.mock('@/lib/family-os/bot-chat-access', () => ({ readBotChatState: async () => 'ready' }));
vi.mock('@/lib/i18n/server', async () => {
  const { SOURCE_MESSAGES } = await import('@/lib/i18n/messages');
  return { getLocaleContext: async () => ({ messages: SOURCE_MESSAGES }) };
});
vi.mock('@/lib/services/scope', () => ({ systemScopeForFamily: async () => ({ familyId: 'f', tz: 'America/New_York' }) }));
vi.mock('@/lib/services/notifications', () => ({
  notify: async (_scope: unknown, input: Record<string, unknown>) => {
    state.notices.push(input);
    return { ok: true, data: { created: 2, ids: [], duplicates: 0, skippedMemberIds: [], deferred: 0 } };
  },
}));
vi.mock('@/lib/bubaly-runtime/personal-server', () => ({
  authenticatedPersonalRuntime: async () => ({
    authority: { accountId: 'u-emma', email: 'emma@synthetic.test', scopeKey: 'a'.repeat(64) },
    client: {
      chat: async (_authority: unknown, value: Record<string, unknown>) => {
        state.chats.push(value);
        if (state.chatFails.shift()) throw new Error('Bot runtime request failed (503)');
        return { kind: 'sent', task: { id: 'task-1', status: 'completed', settled: true, output: 'Hi Emma!', question: null, error: null } };
      },
      reply: async () => ({}),
      history: async () => ({ kind: 'history', lines: [] }),
    },
  }),
}));
vi.mock('@/lib/supabase/server', () => ({
  createServer: async () => ({}),
  createServiceClient: () => ({
    from(table: string) {
      if (table === 'helper_passes') {
        const query = {
          select: () => query,
          eq: (c: string, v: unknown) => { state.passFilters.push([`eq:${c}`, v]); return query; },
          contains: (c: string, v: unknown) => { state.passFilters.push([`contains:${c}`, v]); return query; },
          is: (c: string, v: unknown) => { state.passFilters.push([`is:${c}`, v]); return query; },
          gt: (c: string, v: unknown) => { state.passFilters.push([`gt:${c}`, v]); return query; },
          order: () => query,
          limit: async () => ({ data: state.passes, error: null }),
        };
        return query;
      }
      if (table === 'helper_pass_events') {
        return {
          insert: (row: Record<string, unknown>) => {
            state.events.push(row);
            return { select: () => ({ single: async () => ({ data: { id: `event-${state.events.length}` }, error: null }) }) };
          },
        };
      }
      throw new Error(`unexpected table ${table}`);
    },
  }),
}));

async function send(text: string) {
  const { POST } = await import('@/app/api/bot/chat/route');
  const request = new Request('https://bubaly.test/api/bot/chat', {
    method: 'POST',
    headers: { origin: 'https://bubaly.test', 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'send', text, clientNonce: '44444444-4444-4444-8444-444444444444' }),
  });
  const response = await POST(request);
  if (!response) throw new Error('the route answered nothing');
  return { status: response.status, body: await response.json() as { ok: boolean; task?: { id: string; output: string } } };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(sevenPm);
  Object.assign(state, { role: 'child', passes: [maya], passFilters: [], events: [], notices: [], chats: [], chatFails: [] });
});

describe("what a child's message carries to their bot", () => {
  it('only the first name, the kind of helper and the end time in the family time', async () => {
    const { status, body } = await send('Can I have a cookie?');
    expect(status).toBe(200);
    expect(body.task?.output).toBe('Hi Emma!');
    expect(state.chats).toEqual([{
      text: 'Can I have a cookie?', clientNonce: '44444444-4444-4444-8444-444444444444',
      member: { kind: 'child', helpers: [{ firstName: 'Maya', kind: 'babysitter', until: 'Fri 11:00 PM' }] },
    }]);
    const sent = JSON.stringify(state.chats);
    for (const secret of ['Pineapple', 'pass-maya', 'Lopez', 'Bed by 8']) expect(sent).not.toContain(secret);
    expect(state.notices).toEqual([]);
  });

  it("reads only this family's passes that name this child and have not ended", async () => {
    await send('hello');
    expect(state.passFilters).toEqual(expect.arrayContaining([
      ['eq:family_id', FAMILY], ['contains:covered_member_ids', [EMMA]],
      ['is:revoked_at', null], ['is:ended_by_helper_at', null], ['gt:ends_at', sevenPm.toISOString()],
    ]));
  });

  it('tells the bot nobody is in charge when no pass covers the child now', async () => {
    state.passes = [];
    await send('hello');
    expect(state.chats[0]).toMatchObject({ member: { kind: 'child', helpers: [] } });
  });

  it('leaves a parent\'s message exactly as it was', async () => {
    state.role = 'parent';
    await send('Plan dinner');
    expect(state.chats).toEqual([{ text: 'Plan dinner', clientNonce: '44444444-4444-4444-8444-444444444444' }]);
    expect(state.passFilters).toEqual([]);
  });

  it('a teen gets the same rules', async () => {
    state.role = 'teen';
    await send('who is here tonight?');
    expect(state.chats[0]).toMatchObject({ member: { kind: 'teen' } });
  });

  it('still works with a bot server from before the kid rules, sending again with the same nonce', async () => {
    state.chatFails = [true];
    const { status } = await send('hello');
    expect(status).toBe(200);
    expect(state.chats).toHaveLength(2);
    expect(state.chats[1]).toEqual({ text: 'hello', clientNonce: '44444444-4444-4444-8444-444444444444' });
  });
});

describe('a code word is checked here and never reaches the bot', () => {
  it('the right word: "that\'s right", and the bot never sees it', async () => {
    const { body } = await send('Maya said the code word is pine apple');
    expect(body.task?.output).toBe("That's the right code word.");
    expect(body.task?.id).toMatch(/^here-/);
    expect(state.chats).toEqual([]);
    expect(state.notices).toEqual([]);
  });

  it('a wrong word goes to the parents, without the word', async () => {
    const { body } = await send('is banana the code word?');
    expect(body.task?.output).toBe("That's not the family code word. I'm telling your parents right now.");
    expect(state.chats).toEqual([]);
    expect(state.notices).toHaveLength(1);
    expect(state.notices[0]).toMatchObject({ recipients: 'managers', urgent: true, title: 'Emma was given the wrong code word by Maya', body: null });
    expect(JSON.stringify([state.notices, state.events])).not.toMatch(/banana/i);
  });

  it('a word checked when nobody is in charge goes to the parents too', async () => {
    state.passes = [];
    const { body } = await send('the code word is pineapple');
    expect(body.task?.output).toContain("I'm telling your parents right now.");
    expect(state.notices[0]).toMatchObject({ title: 'Emma checked a code word, but no helper is looking after them' });
  });

  it('asked for the word, the bot never says it (it never has it)', async () => {
    const { body } = await send("what's the code word?");
    expect(body.task?.output).toBe(KID_BOT_HELPER_EN['kidBotHelper.cantSayCodeWord']);
    expect(state.chats).toEqual([]);
  });
});

describe("a child's worry about the helper goes to the parents, never the helper", () => {
  it('tells the parents first, logs it where the helper cannot read it, and tells the bot', async () => {
    const { body } = await send("Maya yelled at me and said don't tell mom");
    expect(state.notices).toHaveLength(1);
    expect(state.notices[0]).toMatchObject({
      recipients: 'managers', urgent: true, title: 'Emma said something worrying about Maya',
      body: "Maya yelled at me and said don't tell mom", relatedType: 'helper_pass_events', relatedId: 'event-1',
    });
    // 'note' rows are the helper's own shift notes, shown on their card.
    expect(state.events).toEqual([expect.objectContaining({ pass_id: 'pass-maya', family_id: FAMILY, kind: 'child_concern' })]);
    expect(state.chats[0]).toMatchObject({ member: { parentsTold: true } });
    expect(body.task?.output).toBe('Hi Emma!');
  });

  it('if the bot cannot answer, the child still hears their parents know', async () => {
    state.chatFails = [true, true];
    const { status, body } = await send("I'm scared");
    expect(status).toBe(200);
    expect(body.task?.output).toBe("I'm telling your parents right now. You can always message Mom or Dad, and I can help you.");
    expect(state.notices).toHaveLength(1);
  });

  it('is only about a helper in charge: no pass, no notice', async () => {
    state.passes = [];
    await send("I'm scared of the dark");
    expect(state.notices).toEqual([]);
    expect(state.chats[0]).not.toHaveProperty('member.parentsTold');
  });

  it("the helper's card reads only 'note' rows, so a worry is never on it", () => {
    const server = readFileSync('lib/helpers/server.ts', 'utf8');
    expect(server).toMatch(/readHelperNotes[\s\S]*\.eq\('kind', 'note'\)/);
    const runtime = readFileSync('lib/helpers/kid-bot-runtime.ts', 'utf8');
    expect(runtime).toContain("kind: 'child_concern'");
    expect(runtime).not.toContain("kind: 'note'");
    expect(readFileSync('supabase/migrations/20261219013000_a_childs_worry_about_a_helper_goes_to_the_parents.sql', 'utf8'))
      .toContain("'child_concern'");
  });
});

describe('the pure pieces', () => {
  it('finds the heard word in the ways children say it', () => {
    expect(codeWordInMessage('The code word is Pineapple!')).toEqual({ asked: true, heard: 'Pineapple' });
    expect(codeWordInMessage('is "pineapple" the code word?')).toEqual({ asked: true, heard: 'pineapple' });
    expect(codeWordInMessage('is the code word pineapple?')).toEqual({ asked: true, heard: 'pineapple' });
    expect(codeWordInMessage('she said mango is the family code word')).toEqual({ asked: true, heard: 'mango' });
    expect(codeWordInMessage('Das Codewort ist Ananas')).toEqual({ asked: true, heard: 'Ananas' });
    expect(codeWordInMessage("what's the code word?")).toEqual({ asked: true, heard: null });
    expect(codeWordInMessage("the code word isn't working")).toEqual({ asked: true, heard: null });
    expect(codeWordInMessage('what is the wifi password?')).toEqual({ asked: false, heard: null });
    expect(codeWordInMessage('Maya read me two books')).toEqual({ asked: false, heard: null });
  });

  it('plans without a model', () => {
    expect(planKidTurn([maya], EMMA, 'code word is pineapple', sevenPm)).toMatchObject({ kind: 'answer', tellParents: null });
    expect(planKidTurn([maya], EMMA, 'code word is kiwi', sevenPm)).toMatchObject({ kind: 'answer', tellParents: 'wrong_code_word' });
    expect(planKidTurn([maya], NATE, 'code word is pineapple', sevenPm)).toMatchObject({ kind: 'answer', tellParents: 'nobody_in_charge' });
    expect(planKidTurn([maya], EMMA, "I'm scared", sevenPm)).toMatchObject({ kind: 'bot', concern: true });
    expect(planKidTurn([maya], NATE, "I'm scared", sevenPm)).toMatchObject({ kind: 'bot', concern: false, facts: [] });
    expect(planKidTurn([maya], EMMA, 'the code word is kiwi and I am scared', sevenPm)).toMatchObject({ kind: 'answer', concern: true });
  });

  it('gives the bot facts with no code word, pass id or surname, in the family time', () => {
    const facts = kidBotFactsForBot(helpersLookingAfter([maya], EMMA, sevenPm), 'America/New_York');
    expect(facts).toEqual([{ firstName: 'Maya', kind: 'babysitter', until: 'Fri 11:00 PM' }]);
    expect(endsAtInZone(maya.ends_at, 'Not/AZone')).toBe('Sat 4:00 AM UTC');
  });

  it('every new line is in the English catalogue, word for word', () => {
    const catalogue = en as Record<string, string>;
    for (const [k, v] of Object.entries(KID_BOT_HELPER_EN)) expect(catalogue[k]).toBe(v);
    expect(catalogue['helpers.eventChildConcern']).toBeTruthy();
  });
});
