// A family member leaves a short comment on a calendar event ("I'll drive",
// "bring shin guards") and everyone in the family sees it on the event.
//
// Pinned here, through the real service, server actions, assistant tools and
// family export against the in-memory database:
//   - a member comments as THEMSELVES: the author is the session's member and
//     account, never an id the caller sends, and a guest cannot comment;
//   - a comment is 1 to 500 characters once trimmed;
//   - another family's event is not found, and its comments are not read;
//   - the author removes their own, a parent or adult removes anyone's, and a
//     sibling removes nothing;
//   - a retried Send (one submission id) writes one comment;
//   - the export carries each event's comments;
//   - the migration's shape: RLS on, family-scoped policies, no edit, the
//     guest guard, the family-reference guard, the length check, the indexes,
//     and the database probe that proves them on a real Postgres in CI
//     (docs/audit/a-family-member-comments-on-an-event-check.sql);
//   - the event detail screen mounts the comments and asks before removing one;
//   - every string is in all seven complete catalogues.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createInMemorySupabase, type InMemorySupabase } from './helpers/in-memory-supabase';
import type { ServiceScope } from '@/lib/services/types';
import type { UserContext } from '@/lib/supabase/auth';

const seam = vi.hoisted(() => ({ db: null as unknown, ctx: null as unknown }));
vi.mock('@/lib/supabase/server', async (original) => ({ ...await original<object>(), createServer: async () => seam.db }));
vi.mock('@/lib/supabase/auth', async (original) => ({ ...await original<object>(), requireUserContext: async () => seam.ctx }));
vi.mock('@/lib/i18n/server', async (original) => ({
  ...await original<object>(),
  getTranslations: async () => (key: string, params?: Record<string, string | number>) => (params ? `${key}:${JSON.stringify(params)}` : key),
}));
vi.mock('next/cache', () => ({ revalidatePath: () => {} }));

const {
  EVENT_COMMENT_MAX_LENGTH, canCommentOnEvents, canDeleteEventComment, eventCommentProblem, normalizeEventCommentBody,
} = await import('@/lib/calendar/event-comments');
const { addEventComment, deleteEventComment, listEventComments, listCommentsForEvents, EVENT_COMMENT_CODES } = await import('@/lib/services/calendar/comments');
const { addEventCommentAction, deleteEventCommentAction, listEventCommentsAction } = await import('@/app/(app)/dashboard/calendar/comment-actions');
const { getTool } = await import('@/lib/ai/tools/registry');
const { speaksForTheRequester } = await import('@/lib/ai/tools/first-person');
const { buildFamilyExport } = await import('@/lib/privacy/export');

const FAMILY = '00000000-0000-4000-8000-0000000000f1';
const OTHER = '00000000-0000-4000-8000-0000000000f2';
const EVENT = '00000000-0000-4000-8000-0000000000e1';
const OTHER_EVENT = '00000000-0000-4000-8000-0000000000e2';
type Role = 'parent' | 'adult' | 'teen' | 'child' | 'guest';
const MEMBERS: Record<Role, { member: string; user: string; name: string }> = {
  parent: { member: '00000000-0000-4000-8000-0000000000a1', user: '00000000-0000-4000-8000-0000000000b1', name: 'Jordan' },
  adult: { member: '00000000-0000-4000-8000-0000000000a2', user: '00000000-0000-4000-8000-0000000000b2', name: 'Casey' },
  teen: { member: '00000000-0000-4000-8000-0000000000a3', user: '00000000-0000-4000-8000-0000000000b3', name: 'Sam' },
  child: { member: '00000000-0000-4000-8000-0000000000a4', user: '00000000-0000-4000-8000-0000000000b4', name: 'Ava' },
  guest: { member: '00000000-0000-4000-8000-0000000000a5', user: '00000000-0000-4000-8000-0000000000b5', name: 'Pat' },
};
const NOW = new Date('2026-12-18T15:00:00.000Z');

function household(): InMemorySupabase {
  const db = createInMemorySupabase({ userId: MEMBERS.parent.user, uniques: { event_comments: [['family_id', 'idempotency_key']] } });
  db.seed('families', [
    { id: FAMILY, name: 'Synthetic family', timezone: 'America/New_York' },
    { id: OTHER, name: 'Other family', timezone: 'UTC' },
  ]);
  db.seed('family_members', [
    ...(Object.entries(MEMBERS) as [Role, typeof MEMBERS.parent][]).map(([role, m]) => ({
      id: m.member, family_id: FAMILY, user_id: m.user, display_name: m.name, role, is_active: true, birthday: null, color: null, avatar_url: null,
    })),
    { id: '00000000-0000-4000-8000-0000000000a9', family_id: OTHER, user_id: '00000000-0000-4000-8000-0000000000b9', display_name: 'Other', role: 'parent', is_active: true },
  ]);
  const event = (id: string, family: string, title: string) => ({
    id, family_id: family, title, description: null, location: null, category: 'sports', starts_at: '2026-12-19T15:00:00.000Z',
    ends_at: null, all_day: false, recurrence: 'none', recurrence_until: null, assignee_id: null, feed_id: null, external_uid: null,
  });
  db.seed('calendar_events', [event(EVENT, FAMILY, 'Soccer'), event(OTHER_EVENT, OTHER, 'Other practice')]);
  return db;
}

const scopeFor = (db: InMemorySupabase, role: Role, extra: Partial<ServiceScope> = {}): ServiceScope => ({
  db: db as unknown as ServiceScope['db'], familyId: FAMILY, userId: MEMBERS[role].user, memberId: MEMBERS[role].member,
  role, actorKind: 'member', tz: 'America/New_York', now: NOW, ...extra,
});

const ctxFor = (role: Role): UserContext => ({
  user: { id: MEMBERS[role].user, email: null },
  memberships: [],
  active: {
    familyId: FAMILY, role, member: { id: MEMBERS[role].member },
    family: { id: FAMILY, name: 'Synthetic family', timezone: 'America/New_York' },
  },
} as unknown as UserContext);

let db: InMemorySupabase;
beforeEach(() => {
  db = household();
  seam.db = db;
  seam.ctx = ctxFor('parent');
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

const comments = () => db.table('event_comments');

describe('the rules, in one place the screen and the server share', () => {
  it('trims, keeps inner line breaks, and counts characters rather than UTF-16 units', () => {
    expect(normalizeEventCommentBody('  I\'ll drive\r\nback by 6  ')).toBe('I\'ll drive\nback by 6');
    expect(normalizeEventCommentBody(42)).toBe('');
    expect(eventCommentProblem('')).toBe('empty');
    expect(eventCommentProblem('x'.repeat(EVENT_COMMENT_MAX_LENGTH))).toBeNull();
    expect(eventCommentProblem('x'.repeat(EVENT_COMMENT_MAX_LENGTH + 1))).toBe('tooLong');
    expect(eventCommentProblem('⚽'.repeat(EVENT_COMMENT_MAX_LENGTH))).toBeNull();
    expect(EVENT_COMMENT_MAX_LENGTH).toBe(500);
  });

  it('everyone but a guest comments; the author or a parent or adult removes', () => {
    for (const role of ['parent', 'adult', 'teen', 'child', 'caregiver']) expect(canCommentOnEvents(role), role).toBe(true);
    for (const role of ['guest', 'system', '', null, undefined]) expect(canCommentOnEvents(role), String(role)).toBe(false);
    const mine = { author_member_id: 'm-1' };
    expect(canDeleteEventComment({ role: 'child', memberId: 'm-1' }, mine)).toBe(true);
    expect(canDeleteEventComment({ role: 'teen', memberId: 'm-2' }, mine)).toBe(false);
    expect(canDeleteEventComment({ role: 'parent', memberId: 'm-2' }, mine)).toBe(true);
    expect(canDeleteEventComment({ role: 'adult', memberId: 'm-2' }, mine)).toBe(true);
    expect(canDeleteEventComment({ role: 'guest', memberId: 'm-1' }, mine)).toBe(false);
    expect(canDeleteEventComment({ role: 'teen', memberId: null }, { author_member_id: null })).toBe(false);
  });
});

describe('the service', () => {
  it('a child comments as themselves, and the whole family reads it with the author named', async () => {
    const added = await addEventComment(scopeFor(db, 'child'), { eventId: EVENT, body: '  Bring shin guards  ' });
    expect(added.ok).toBe(true);
    expect(comments()).toHaveLength(1);
    expect(comments()[0]).toMatchObject({
      family_id: FAMILY, event_id: EVENT, author_member_id: MEMBERS.child.member, author_id: MEMBERS.child.user, body: 'Bring shin guards',
    });
    if (added.ok) expect(added.data).toMatchObject({ eventTitle: 'Soccer', comment: { authorName: 'Ava', mine: true, canDelete: true } });

    for (const role of ['parent', 'teen', 'guest'] as const) {
      const read = await listEventComments(scopeFor(db, role), EVENT);
      expect(read.ok, role).toBe(true);
      if (!read.ok) continue;
      expect(read.data.comments.map((c) => [c.body, c.authorName])).toEqual([['Bring shin guards', 'Ava']]);
      expect(read.data.canComment, role).toBe(role !== 'guest');
      expect(read.data.comments[0].canDelete, role).toBe(role === 'parent');
      expect(read.data.comments[0].mine, role).toBe(false);
    }
  });

  it('a guest is refused, and nothing is written', async () => {
    const res = await addEventComment(scopeFor(db, 'guest'), { eventId: EVENT, body: 'Grandma will bring snacks' });
    expect(res).toMatchObject({ ok: false, code: 'denied' });
    expect(comments()).toHaveLength(0);
  });

  it('a scope that cannot say whose words these are writes nothing', async () => {
    const res = await addEventComment(scopeFor(db, 'parent', { memberId: null, userId: null, role: 'system', actorKind: 'system' }), { eventId: EVENT, body: 'Hello' });
    expect(res).toMatchObject({ ok: false, code: 'denied' });
    expect(comments()).toHaveLength(0);
  });

  it('refuses an empty or over-long comment with a code the screen can translate', async () => {
    expect(await addEventComment(scopeFor(db, 'teen'), { eventId: EVENT, body: '   ' })).toMatchObject({ ok: false, code: EVENT_COMMENT_CODES.empty });
    expect(await addEventComment(scopeFor(db, 'teen'), { eventId: EVENT, body: 'x'.repeat(501) })).toMatchObject({ ok: false, code: EVENT_COMMENT_CODES.tooLong });
    expect(comments()).toHaveLength(0);
  });

  it('another family\'s event is not found, for reading or writing', async () => {
    expect(await addEventComment(scopeFor(db, 'parent'), { eventId: OTHER_EVENT, body: 'Hi' })).toMatchObject({ ok: false, code: 'not_found' });
    expect(await listEventComments(scopeFor(db, 'parent'), OTHER_EVENT)).toMatchObject({ ok: false, code: 'not_found' });
    db.seed('event_comments', [{ family_id: OTHER, event_id: OTHER_EVENT, author_member_id: null, author_id: null, body: 'Theirs', idempotency_key: null }]);
    const read = await listEventComments(scopeFor(db, 'parent'), EVENT);
    expect(read.ok && read.data.comments).toEqual([]);
  });

  it('the author removes their own; a sibling removes nothing; a parent and an adult remove anyone\'s', async () => {
    const child = await addEventComment(scopeFor(db, 'child'), { eventId: EVENT, body: 'Mine' });
    const teen = await addEventComment(scopeFor(db, 'teen'), { eventId: EVENT, body: 'I\'ll drive' });
    if (!child.ok || !teen.ok) throw new Error('setup');

    expect(await deleteEventComment(scopeFor(db, 'teen'), child.data.comment.id)).toMatchObject({ ok: false, code: 'denied' });
    expect(await deleteEventComment(scopeFor(db, 'guest'), child.data.comment.id)).toMatchObject({ ok: false, code: 'denied' });
    expect(comments()).toHaveLength(2);

    expect(await deleteEventComment(scopeFor(db, 'child'), child.data.comment.id)).toMatchObject({ ok: true });
    expect(comments().map((c) => c.body)).toEqual(['I\'ll drive']);

    expect(await deleteEventComment(scopeFor(db, 'adult'), teen.data.comment.id)).toMatchObject({ ok: true });
    expect(comments()).toHaveLength(0);
    expect(await deleteEventComment(scopeFor(db, 'parent'), teen.data.comment.id)).toMatchObject({ ok: false, code: 'not_found' });
  });

  it('a retried call under one key writes one comment', async () => {
    const scope = scopeFor(db, 'teen', { idempotencyKey: 'synthetic-key' });
    const first = await addEventComment(scope, { eventId: EVENT, body: 'I\'ll drive' });
    const again = await addEventComment(scope, { eventId: EVENT, body: 'I\'ll drive' });
    expect(first.ok && again.ok).toBe(true);
    if (first.ok && again.ok) expect(again.data.comment.id).toBe(first.data.comment.id);
    expect(comments()).toHaveLength(1);
  });

  it('the export reader keeps to the events asked about, oldest first', async () => {
    db.seed('event_comments', [
      { family_id: FAMILY, event_id: EVENT, author_member_id: MEMBERS.teen.member, author_id: MEMBERS.teen.user, body: 'second', idempotency_key: null, created_at: '2026-12-18T11:00:00.000Z' },
      { family_id: FAMILY, event_id: EVENT, author_member_id: MEMBERS.child.member, author_id: MEMBERS.child.user, body: 'first', idempotency_key: null, created_at: '2026-12-18T10:00:00.000Z' },
      { family_id: FAMILY, event_id: '00000000-0000-4000-8000-0000000000e9', author_member_id: null, author_id: null, body: 'not asked', idempotency_key: null },
      { family_id: OTHER, event_id: EVENT, author_member_id: null, author_id: null, body: 'other family', idempotency_key: null },
    ]);
    const read = await listCommentsForEvents(scopeFor(db, 'parent'), [EVENT]);
    expect(read.ok && read.data.comments.map((c) => c.body)).toEqual(['first', 'second']);
    expect(read.ok && read.data.capped).toBe(false);
    expect(await listCommentsForEvents(scopeFor(db, 'parent'), [])).toEqual({ ok: true, data: { comments: [], capped: false } });
  });
});

describe('the server actions', () => {
  it('add, list and remove as the session\'s own member', async () => {
    seam.ctx = ctxFor('teen');
    const added = await addEventCommentAction({ eventId: EVENT, body: 'I\'ll drive', submissionId: '11111111-1111-4111-8111-111111111111' });
    expect(added).toMatchObject({ ok: true, comment: { body: 'I\'ll drive', authorName: 'Sam', mine: true, canDelete: true } });
    expect(comments()[0]).toMatchObject({ author_member_id: MEMBERS.teen.member, author_id: MEMBERS.teen.user });

    // The same Send again (one submission id): still one comment.
    await addEventCommentAction({ eventId: EVENT, body: 'I\'ll drive', submissionId: '11111111-1111-4111-8111-111111111111' });
    expect(comments()).toHaveLength(1);

    const listed = await listEventCommentsAction({ eventId: EVENT });
    expect(listed).toMatchObject({ ok: true, data: { canComment: true, comments: [{ body: 'I\'ll drive' }] } });

    if (!added.ok) throw new Error('setup');
    expect(await deleteEventCommentAction({ commentId: added.comment.id })).toEqual({ ok: true, id: added.comment.id });
    expect(comments()).toHaveLength(0);
  });

  it('a guest is refused before anything is read or written', async () => {
    seam.ctx = ctxFor('guest');
    expect(await addEventCommentAction({ eventId: EVENT, body: 'Hello' })).toEqual({ ok: false, error: 'eventComments.notAllowed' });
    expect(comments()).toHaveLength(0);
  });

  it('turns each refusal into a sentence in the reader\'s language', async () => {
    seam.ctx = ctxFor('child');
    expect(await addEventCommentAction({ eventId: EVENT, body: '  ' })).toEqual({ ok: false, error: 'eventComments.writeSomethingFirst' });
    expect(await addEventCommentAction({ eventId: EVENT, body: 'x'.repeat(501) })).toEqual({ ok: false, error: 'eventComments.tooLong:{"max":500}' });
    expect(await addEventCommentAction({ eventId: EVENT, body: 'x'.repeat(5000) })).toEqual({ ok: false, error: 'eventComments.tooLong:{"max":500}' });
    expect(await addEventCommentAction({ eventId: OTHER_EVENT, body: 'Hi' })).toEqual({ ok: false, error: 'eventComments.notFound' });
    expect(await addEventCommentAction({ eventId: 'not-an-id', body: 'Hi' })).toEqual({ ok: false, error: 'eventComments.couldNotSave' });
    expect(await listEventCommentsAction({ eventId: 'not-an-id' })).toEqual({ ok: false, error: 'eventComments.notFound' });
    expect(await deleteEventCommentAction({ commentId: 'not-an-id' })).toEqual({ ok: false, error: 'eventComments.notFound' });
    expect(comments()).toHaveLength(0);
  });

  it('a sibling\'s remove is refused', async () => {
    const theirs = await addEventComment(scopeFor(db, 'child'), { eventId: EVENT, body: 'Mine' });
    if (!theirs.ok) throw new Error('setup');
    seam.ctx = ctxFor('teen');
    expect(await deleteEventCommentAction({ commentId: theirs.data.comment.id })).toEqual({ ok: false, error: 'eventComments.notAllowed' });
    expect(comments()).toHaveLength(1);
  });

  it('is rate limited per person', async () => {
    const person = { ...ctxFor('adult'), user: { id: '00000000-0000-4000-8000-00000000ffff', email: null } } as unknown as UserContext;
    seam.ctx = person;
    const results = [];
    for (let i = 0; i < 21; i++) results.push(await addEventCommentAction({ eventId: EVENT, body: `note ${i}` }));
    expect(results.slice(0, 20).every((r) => r.ok)).toBe(true);
    expect(results[20]).toEqual({ ok: false, error: 'eventComments.slowDown' });
  });
});

describe('the assistant\'s tools', () => {
  it('reads and adds comments through the same service, as the asking person', async () => {
    const add = getTool('calendar.addEventComment');
    const list = getTool('calendar.listEventComments');
    expect(add).toMatchObject({ domain: 'calendar', capability: 'create', risk: 'medium', readOnly: false });
    expect(list).toMatchObject({ domain: 'calendar', capability: 'view', risk: 'low', readOnly: true });
    expect(typeof add?.idempotencyFrom).toBe('function');
    // Its words go out in the asker's name, so nobody else may edit them on approval.
    expect(speaksForTheRequester('calendar.addEventComment')).toBe(true);
    expect(speaksForTheRequester('calendar.listEventComments')).toBe(false);

    const added = await add!.execute(scopeFor(db, 'teen'), { event_id: EVENT, body: 'I\'ll drive' } as never);
    expect(added).toMatchObject({ ok: true, data: { event_id: EVENT, event_title: 'Soccer', body: 'I\'ll drive' } });
    expect(comments()[0]).toMatchObject({ author_member_id: MEMBERS.teen.member });

    const read = await list!.execute(scopeFor(db, 'guest'), { event_id: EVENT } as never);
    expect(read).toMatchObject({ ok: true, data: { comments: [{ author: 'Sam', body: 'I\'ll drive' }], truncated: false } });

    expect(await add!.execute(scopeFor(db, 'guest'), { event_id: EVENT, body: 'Hi' } as never)).toMatchObject({ ok: false, code: 'denied' });
  });

  it('takes no author from the model', () => {
    const src = readFileSync('lib/ai/tools/calendar.ts', 'utf8');
    const add = src.slice(src.indexOf("name: 'calendar.addEventComment'"));
    const input = add.slice(add.indexOf('input: z.object({'), add.indexOf('output:'));
    expect(input).not.toMatch(/author|member/);
  });
});

describe('the family export', () => {
  it('carries each event\'s comments on the event', async () => {
    db.seed('event_comments', [
      { family_id: FAMILY, event_id: EVENT, author_member_id: MEMBERS.teen.member, author_id: MEMBERS.teen.user, body: 'I\'ll drive', idempotency_key: null },
    ]);
    const built = await buildFamilyExport(scopeFor(db, 'parent'));
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const calendar = built.data.sections.find((s) => s.key === 'calendar');
    const events = calendar?.data as { id: string; comments: { body: string; author_member_id: string }[] }[];
    expect(events.find((e) => e.id === EVENT)?.comments).toEqual([
      expect.objectContaining({ body: 'I\'ll drive', author_member_id: MEMBERS.teen.member }),
    ]);
    // Never the client's dedupe key or the author's account id.
    expect(JSON.stringify(calendar?.data)).not.toContain('idempotency_key');
    expect(calendar?.truncated).toBe(false);
  });
});

describe('the migration', () => {
  const dir = 'supabase/migrations';
  const file = readdirSync(dir).find((f) => /^\d{14}_a_family_member_comments_on_an_event\.sql$/.test(f));
  const sql = file ? readFileSync(join(dir, file), 'utf8') : '';
  const code = sql.split('\n').filter((line) => !/^\s*--/.test(line)).join('\n');

  it('is one UTC-timestamped migration', () => {
    expect(file).toBeDefined();
    expect(readdirSync(dir).filter((f) => /event_comments|comments_on_an_event/.test(f))).toEqual([file]);
  });

  it('creates a family-scoped table with RLS on and the length check', () => {
    expect(code).toMatch(/create table if not exists public\.event_comments/);
    expect(code).toMatch(/family_id uuid not null references public\.families\(id\) on delete cascade/);
    expect(code).toMatch(/event_id uuid not null references public\.calendar_events\(id\) on delete cascade/);
    expect(code).toMatch(/author_member_id uuid references public\.family_members\(id\) on delete set null/);
    expect(code).toMatch(/char_length\(btrim\(body\)\) between 1 and 500/);
    expect(code).toMatch(/alter table public\.event_comments enable row level security/);
  });

  it('reads by membership, writes as yourself and not as a guest, removes as the author or a manager, and never edits', () => {
    expect(code).toMatch(/create policy event_comments_select[\s\S]*?using \(public\.is_family_member\(family_id\)\)/);
    const insert = code.slice(code.indexOf('create policy event_comments_insert'), code.indexOf('create policy event_comments_delete'));
    expect(insert).toMatch(/author_id = auth\.uid\(\)/);
    expect(insert).toMatch(/fm\.family_id = event_comments\.family_id/);
    expect(insert).toMatch(/fm\.user_id = auth\.uid\(\)/);
    expect(insert).toMatch(/fm\.is_active/);
    expect(insert).toMatch(/<> 'guest'/);
    const del = code.slice(code.indexOf('create policy event_comments_delete'));
    expect(del).toMatch(/public\.can_manage_family\(family_id\)/);
    expect(del).toMatch(/author_id = auth\.uid\(\)/);
    expect(code).not.toMatch(/for update|for all/);
    expect(code).toMatch(/revoke all on public\.event_comments from anon, authenticated/);
    expect(code).not.toMatch(/grant[^;]*update[^;]*on public\.event_comments to authenticated/);
  });

  it('wires the guest guard and the family-reference guard', () => {
    expect(code).toMatch(/execute function public\.household_write_is_not_a_guests\(\)/);
    expect(code).toMatch(/reference_shares_family\('event_id', 'calendar_events'\)/);
    expect(code).toMatch(/reference_shares_family\('author_member_id', 'family_members'\)/);
  });

  it('indexes the family read, every foreign key, and the dedupe key', () => {
    expect(code).toMatch(/on public\.event_comments \(family_id, event_id, created_at\)/);
    expect(code).toMatch(/on public\.event_comments \(event_id\)/);
    expect(code).toMatch(/on public\.event_comments \(author_member_id\)/);
    expect(code).toMatch(/on public\.event_comments \(author_id\)/);
    expect(code).toMatch(/unique index if not exists event_comments_idempotency_key_uniq\s+on public\.event_comments \(family_id, idempotency_key\)\s+where idempotency_key is not null/);
  });

  it('is proven on a real database by a probe, and recorded as a table a filtered delete can hit', () => {
    const probe = readFileSync('docs/audit/a-family-member-comments-on-an-event-check.sql', 'utf8');
    for (const breach of ['commented as a sibling', 'a guest commented', 'another family wrote into this family', 'points at another family', 'deleted a sibling', 'was edited', 'outlived their event']) {
      expect(probe).toContain(breach);
    }
    expect(readFileSync('docs/audit/gated-write-tables-check.sql', 'utf8')).toMatch(/'event_comments'/);
  });

  it('is typed by hand in lib/database.types.ts, with no Update shape', () => {
    const types = readFileSync('lib/database.types.ts', 'utf8');
    const entry = types.slice(types.indexOf('      event_comments: T<'), types.indexOf('      family_dates: T<'));
    for (const column of ['id', 'family_id', 'event_id', 'author_member_id', 'author_id', 'body', 'idempotency_key', 'created_at']) expect(entry).toContain(`${column}`);
    expect(entry).toMatch(/\n\s+never\n\s+>;/);
  });
});

describe('the event detail screen', () => {
  const modal = readFileSync('components/modules/event-detail-modal.tsx', 'utf8');
  const ui = readFileSync('components/calendar/event-comments.tsx', 'utf8');

  it('mounts the comments on a native event only, with the modal\'s own confirm', () => {
    expect(modal).toContain("import { EventComments } from '@/components/calendar/event-comments';");
    expect(modal).toMatch(/<EventComments eventId=\{event\.id\} askConfirm=\{askConfirm\} \/>/);
    const native = modal.slice(modal.indexOf('function NativeEventDetailModal'));
    expect(native).toContain('<EventComments');
    expect(modal.slice(0, modal.indexOf('function NativeEventDetailModal'))).not.toContain('<EventComments');
  });

  it('asks before removing, and opens no second confirm of its own', () => {
    const remove = ui.slice(ui.indexOf('async function removeComment'), ui.indexOf('return (', ui.indexOf('async function removeComment')));
    expect(remove.indexOf('askConfirm(')).toBeGreaterThan(-1);
    expect(remove.indexOf('askConfirm(')).toBeLessThan(remove.indexOf('deleteEventCommentAction('));
    expect(ui).not.toMatch(/useConfirm\(/);
  });

  it('draws only what the server decided, in the family\'s zone, in the reader\'s language', () => {
    expect(ui).toMatch(/c\.canDelete &&/);
    expect(ui).toMatch(/state\.data\.canComment \?/);
    expect(ui).toMatch(/format\.fmtDateTime\(c\.createdAt\)/);
    expect(ui).not.toMatch(/new Intl\.|toLocale\w*String\(/);
    expect(ui).toMatch(/maxLength=\{EVENT_COMMENT_MAX_LENGTH\}/);
    // A failed read is an error with a retry, never "no comments".
    expect(ui).toMatch(/state\.status === 'error' && <ErrorState/);
    for (const key of ui.matchAll(/t\('([^']+)'/g)) expect(key[1]).toMatch(/^(eventComments\.|confirm\.cannotBeUndone$)/);
  });

  it('mints one submission id per comment, so a double tap writes one', () => {
    expect(ui).toMatch(/submission\.current \?\?= newSubmissionId\(\)/);
    expect(ui).toMatch(/submissionId: submission\.current/);
  });
});

describe('the catalogues', () => {
  const read = (locale: string) => JSON.parse(readFileSync(`lib/i18n/messages/${locale}.json`, 'utf8')) as Record<string, string>;
  const en = read('en-US');
  const keys = Object.keys(en).filter((k) => k.startsWith('eventComments.'));
  const used = new Set([
    ...[...readFileSync('components/calendar/event-comments.tsx', 'utf8').matchAll(/t\('(eventComments\.[^']+)'/g)].map((m) => m[1]),
    ...[...readFileSync('app/(app)/dashboard/calendar/comment-actions.ts', 'utf8').matchAll(/t\('(eventComments\.[^']+)'/g)].map((m) => m[1]),
  ]);

  it('carries every key the screen and the actions use', () => {
    expect(used.size).toBeGreaterThan(15);
    for (const key of used) expect(en[key], key).toBeTruthy();
  });

  it.each(['de-DE', 'es-ES', 'fr-FR', 'it-IT', 'nl-NL', 'pt-PT'])('%s translates every one', (locale) => {
    const catalogue = read(locale);
    for (const key of keys) {
      expect(catalogue[key], `${locale} ${key}`).toBeTruthy();
      expect(catalogue[key], `${locale} ${key} is still English`).not.toBe(en[key]);
      for (const param of en[key].match(/\{\w+\}/g) ?? []) expect(catalogue[key], `${locale} ${key}`).toContain(param);
    }
  });
});
