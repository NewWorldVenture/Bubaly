/**
 * Every member gets a bot they set up themselves (migration 20261218174500,
 * app/(app)/family/member-actions.ts and bot-actions.ts), driven through the
 * real server actions against the in-memory database:
 *   - a parent adds a member and their bot is there to set up straight away;
 *   - the member's own setup is theirs, and a child's sits inside the limits
 *     a parent sets;
 *   - removing a member retires their bot.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInMemorySupabase, type InMemorySupabase } from './helpers/in-memory-supabase';

const FAMILY = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
const state = vi.hoisted(() => ({
  db: null as unknown,
  viewer: { userId: '11111111-1111-4111-8111-111111111111', memberId: 'mum', role: 'parent' },
}));

vi.mock('@/lib/supabase/auth', () => ({
  requireUserContext: async () => ({
    user: { id: state.viewer.userId },
    memberships: [],
    active: { familyId: 'ffffffff-ffff-4fff-8fff-ffffffffffff', role: state.viewer.role, member: { id: state.viewer.memberId } },
  }),
}));
vi.mock('@/lib/supabase/server', () => ({ createServer: async () => state.db, createServiceClient: () => state.db }));
vi.mock('@/lib/i18n/server', () => ({ getTranslations: async () => (key: string) => key }));
vi.mock('@/lib/server/audit', () => ({ logAudit: async () => {} }));
vi.mock('next/cache', () => ({ revalidatePath: () => {} }));

const { addFamilyMemberAction, removeFamilyMemberAction } = await import('@/app/(app)/family/member-actions');
const { getMemberBotAction, getMyBotAction, listMemberBotsAction, saveMemberBotAction } = await import('@/app/(app)/family/bot-actions');

let db: InMemorySupabase;
const as = (memberId: string, role: string) => { state.viewer = { ...state.viewer, memberId, role }; };
const botOf = (memberId: string) => db.table('family_os_member_bots').find((b) => b.member_id === memberId);

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  // The columns' defaults, as 20261218150000 and 20261218174500 give them: a
  // bot is made with the member's name and level only, and the database fills
  // in the rest (a child's tone stays 'warm' until someone may change it).
  db = createInMemorySupabase({
    userId: state.viewer.userId,
    defaults: {
      family_os_member_bots: {
        permission_level: 'draft', paused: false, share_free_busy: false, avatar: '🤖', tone: 'warm', focus_areas: [],
        permission_ceiling: null, member_can_edit: true, personalized_at: null, member_setup_at: null, retired_at: null,
        shape: 'bot', color: 'violet', image_path: null,
      },
    },
  });
  Object.assign(db.auth, {
    getUser: async () => ({ data: { user: { id: state.viewer.userId } }, error: null }),
    admin: {
      getUserById: async (id: string) => ({ data: { user: { id, email: null, app_metadata: {}, user_metadata: {} } }, error: null }),
      updateUserById: async () => ({ data: { user: null }, error: null }),
    },
  });
  state.db = db;
  as('mum', 'parent');
  db.seed('family_members', [
    { id: 'mum', family_id: FAMILY, user_id: state.viewer.userId, role: 'parent', is_active: true, display_name: 'Sam Lee' },
    { id: 'pat', family_id: FAMILY, user_id: '33333333-3333-4333-8333-333333333333', role: 'adult', is_active: true, display_name: 'Pat' },
  ]);
});
afterEach(() => vi.restoreAllMocks());

describe('adding a member', () => {
  it('gives them a bot named for them, at their role\'s starting level', async () => {
    const added = await addFamilyMemberAction({ display_name: 'Leo', role: 'child' });
    expect(added).toMatchObject({ ok: true, botReady: true });
    const memberId = (added as { memberId: string }).memberId;
    expect(botOf(memberId)).toMatchObject({ family_id: FAMILY, display_name: "Leo's Bubaly", permission_level: 'observe' });
  });

  it('only a manager adds, and only roles they may give', async () => {
    as('pat', 'teen');
    expect(await addFamilyMemberAction({ display_name: 'Leo', role: 'child' })).toEqual({ ok: false, error: 'errors.thatChangeWasNotSaved' });
    as('mum', 'parent');
    expect((await addFamilyMemberAction({ display_name: '  ', role: 'child' })).ok).toBe(false);
    expect(db.table('family_members')).toHaveLength(2);
  });

  it('a member already in the family gets their bot the first time bots are listed', async () => {
    const listed = await listMemberBotsAction();
    expect(listed.ok && listed.bots.map((b) => b.bot.displayName).sort()).toEqual(["Pat's Bubaly", "Sam's Bubaly"]);
    expect(db.table('family_os_member_bots')).toHaveLength(2);
  });
});

describe('setting up and changing a bot', () => {
  it('an adult sets up their own; their first finish is recorded and they are not asked again', async () => {
    as('pat', 'adult');
    const mine = await getMyBotAction();
    expect(mine).toMatchObject({ ok: true, needsSetup: true });
    const saved = await saveMemberBotAction({ memberId: 'pat', changes: {
      displayName: 'Atlas', avatar: '🦉', tone: 'calm', focusAreas: ['calendar', 'money'], permissionLevel: 'execute_with_approval', finishSetup: true,
    } });
    expect(saved.ok).toBe(true);
    expect(botOf('pat')).toMatchObject({ display_name: 'Atlas', avatar: '🦉', tone: 'calm', permission_level: 'execute_with_approval' });
    expect(botOf('pat')?.member_setup_at).toBeTruthy();
    expect(await getMyBotAction()).toMatchObject({ ok: true, needsSetup: false });
  });

  it('a parent sets a child\'s limits and the child chooses inside them', async () => {
    const added = await addFamilyMemberAction({ display_name: 'Leo', role: 'child' });
    const leo = (added as { memberId: string }).memberId;
    const forParent = await getMemberBotAction(leo);
    expect(forParent.ok && forParent.view.rights.parentControls).toBe(true);
    expect(forParent.ok && forParent.view.roleCap).toBe('recommend');
    expect((await saveMemberBotAction({ memberId: leo, changes: { permissionLevel: 'draft' } })).ok).toBe(false);
    expect((await saveMemberBotAction({ memberId: leo, changes: { memberCanEdit: false, focusAreas: ['homework'] } })).ok).toBe(true);

    as(leo, 'child');
    const tone = await saveMemberBotAction({ memberId: leo, changes: { tone: 'playful' } });
    expect(tone).toMatchObject({ ok: false, reason: 'locked', error: 'memberBots.lockedByParent' });
    expect((await saveMemberBotAction({ memberId: leo, changes: { avatar: '🦄', finishSetup: true } })).ok).toBe(true);
    expect(botOf(leo)).toMatchObject({ avatar: '🦄', tone: 'warm', focus_areas: ['homework'] });
  });

  it('nobody but a parent or the member opens a member\'s bot', async () => {
    as('pat', 'adult');
    expect(await getMemberBotAction('mum')).toEqual({ ok: false, error: 'memberBots.notFound' });
    expect((await saveMemberBotAction({ memberId: 'mum', changes: { paused: true } })).ok).toBe(false);
  });

  it('a save made over someone else\'s newer change is refused', async () => {
    as('pat', 'adult');
    await getMyBotAction();
    botOf('pat')!.updated_at = '2026-12-18T15:00:00.000Z';
    const stale = await saveMemberBotAction({ memberId: 'pat', expectedUpdatedAt: '2026-12-18T14:00:00.000Z', changes: { tone: 'direct' } });
    expect(stale).toMatchObject({ ok: false, reason: 'changed' });
    expect(botOf('pat')?.tone).not.toBe('direct');
  });
});

describe('removing a member', () => {
  it('pauses and retires their bot, and it can no longer be changed', async () => {
    await listMemberBotsAction();
    const removed = await removeFamilyMemberAction({ memberId: 'pat' });
    expect(removed).toMatchObject({ ok: true, botRetired: true });
    expect(botOf('pat')).toMatchObject({ paused: true, share_free_busy: false });
    expect(botOf('pat')?.retired_at).toBeTruthy();
    expect(await saveMemberBotAction({ memberId: 'pat', changes: { paused: false } })).toMatchObject({ ok: false, reason: 'retired' });
  });
});
