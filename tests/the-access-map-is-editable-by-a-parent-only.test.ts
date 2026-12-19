/**
 * The family access map (app/(app)/family/access, lib/access-map), driven
 * through the real server actions against the in-memory database:
 *   - every member lands on the ring their role puts them on, with their bot,
 *     and pending invites on the temporary ring;
 *   - only a parent is offered changes, and only a manager may revoke an
 *     invite (a child cannot, from the map or by calling the action);
 *   - a provider that throws is reported unavailable and the rest still draw;
 *   - an edit for a provider this build does not know is refused, and one it
 *     does know reaches it only for a parent or the grant's owner.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInMemorySupabase, type InMemorySupabase } from './helpers/in-memory-supabase';

const FAMILY = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
const OTHER_FAMILY = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const INVITE = 'a1111111-1111-4111-8111-111111111111';
const ACCEPTED_INVITE = 'a2222222-2222-4222-8222-222222222222';
const OTHER_FAMILYS_INVITE = 'a3333333-3333-4333-8333-333333333333';

const state = vi.hoisted(() => ({
  db: null as unknown,
  viewer: { userId: '11111111-1111-4111-8111-111111111111', memberId: 'sam', role: 'parent' },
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

const {
  getAccessMapAction, revokeAccessAction, changeAccessExpiryAction, revokeFamilyInviteAction,
} = await import('@/app/(app)/family/access-actions');
const { ACCESS_PROVIDERS } = await import('@/lib/access-map/providers');
type Provider = (typeof ACCESS_PROVIDERS)[number];

let db: InMemorySupabase;
const as = (memberId: string, role: string) => { state.viewer = { ...state.viewer, memberId, role }; };
const inviteRow = (id: string) => db.table('invites').find((row) => row.id === id);
const future = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();

/** Add a provider for one test; taken out again in afterEach. */
const added: Provider[] = [];
function plugIn(provider: Provider) { ACCESS_PROVIDERS.push(provider); added.push(provider); }

async function loadMap() {
  const res = await getAccessMapAction();
  const node = (id: string) => res.nodes.find((n) => n.id === id);
  return { ...res, node };
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  db = createInMemorySupabase({ userId: state.viewer.userId });
  state.db = db;
  as('sam', 'parent');
  db.seed('family_members', [
    { id: 'sam', family_id: FAMILY, user_id: state.viewer.userId, role: 'parent', is_active: true, display_name: 'Sam Lee' },
    { id: 'pat', family_id: FAMILY, user_id: '33333333-3333-4333-8333-333333333333', role: 'adult', is_active: true, display_name: 'Pat' },
    { id: 'leo', family_id: FAMILY, user_id: null, role: 'child', is_active: true, display_name: 'Leo' },
    { id: 'nana', family_id: FAMILY, user_id: null, role: 'guest', is_active: true, display_name: 'Nana' },
    { id: 'jo', family_id: FAMILY, user_id: null, role: 'caregiver', is_active: true, display_name: 'Jo' },
    { id: 'gone', family_id: FAMILY, user_id: null, role: 'guest', is_active: false, display_name: 'Someone who left' },
  ]);
  db.seed('family_os_member_bots', [
    { id: 'bot-leo', family_id: FAMILY, member_id: 'leo', display_name: 'Sparky', avatar: '🦄', tone: 'playful', permission_level: 'observe', paused: true, updated_at: '2026-12-18T10:00:00.000Z' },
  ]);
  db.seed('invites', [
    { id: INVITE, family_id: FAMILY, email: 'helper@example.com', role: 'caregiver', status: 'pending', expires_at: future(5), created_at: '2026-12-17T10:00:00.000Z' },
    { id: ACCEPTED_INVITE, family_id: FAMILY, email: 'pat@example.com', role: 'adult', status: 'accepted', expires_at: future(5), created_at: '2026-12-01T10:00:00.000Z' },
    { id: OTHER_FAMILYS_INVITE, family_id: OTHER_FAMILY, email: 'someone@example.com', role: 'adult', status: 'pending', expires_at: future(5), created_at: '2026-12-17T10:00:00.000Z' },
  ]);
});
afterEach(() => {
  for (const provider of added.splice(0)) ACCESS_PROVIDERS.splice(ACCESS_PROVIDERS.indexOf(provider), 1);
  vi.restoreAllMocks();
});

describe('the map', () => {
  it('puts each member on the ring their role gives them, with their own bot, and pending invites on the temporary ring', async () => {
    const map = await loadMap();
    expect(map.ok).toBe(true);
    expect(map.unavailable).toEqual([]);
    expect(map.viewer).toEqual({ memberId: 'sam', role: 'parent', canEdit: true });

    const rings = Object.fromEntries(map.nodes.map((n) => [n.id, n.ring]));
    expect(rings).toEqual({ sam: 'family', pat: 'family', leo: 'family', nana: 'extended', jo: 'temporary', [INVITE]: 'temporary' });

    // Everyone listed has a bot (made on first read where there was none), and
    // a paused one shows paused with a way to resume it.
    for (const id of ['sam', 'pat', 'nana', 'jo']) expect(map.node(id)?.bot, id).toMatchObject({ paused: false });
    expect(map.node('leo')).toMatchObject({ kind: 'member', status: 'paused', bot: { name: 'Sparky', avatar: '🦄', paused: true } });
    expect(map.node('leo')?.actions.map((a) => a.type)).toContain('resume_bot');

    // An invite not yet accepted, from this family only.
    expect(map.node(INVITE)).toMatchObject({ kind: 'invite', label: 'helper@example.com', role: 'caregiver', status: 'pending', providerId: 'invites' });
    expect(map.node(ACCEPTED_INVITE)).toBeUndefined();
    expect(map.node(OTHER_FAMILYS_INVITE)).toBeUndefined();

    // The kinds still to come are not supplied yet, so the map says so instead of drawing a gap.
    expect(map.supplied).toEqual(expect.arrayContaining(['member', 'invite']));
    expect(map.supplied).not.toContain('family_link');
    // Helper passes are a provider of their own now (lib/access-map/helper-passes.ts).
    expect(map.supplied).toContain('helper_grant');
  });

  it('offers a parent every change on others, but not their own role or removal', async () => {
    const map = await loadMap();
    const pat = map.node('pat')!;
    expect(pat.actions.map((a) => a.type).sort()).toEqual(['change_role', 'open_bot', 'pause_bot', 'remove_member']);
    const role = pat.actions.find((a) => a.type === 'change_role');
    expect(role).toMatchObject({ current: 'adult', allowed: ['parent', 'adult', 'teen', 'child', 'caregiver', 'guest'] });
    expect(map.node('sam')!.actions.map((a) => a.type).sort()).toEqual(['open_bot', 'pause_bot']);
    expect(map.node(INVITE)!.actions).toEqual([{ type: 'revoke_invite', inviteId: INVITE }]);
  });

  it('shows anyone else who is in the family, only their own bot, and nothing to change', async () => {
    as('pat', 'adult');
    const map = await loadMap();
    expect(map.viewer.canEdit).toBe(false);
    expect(map.node('pat')).toMatchObject({ bot: { paused: false }, actions: [{ type: 'open_bot', memberId: 'pat', href: '/family/bots/pat' }] });
    for (const id of ['sam', 'leo', 'nana', 'jo']) expect(map.node(id), id).toMatchObject({ bot: null, actions: [] });
    // An adult manages invites in Settings, so sees them, but changes nothing from the map.
    expect(map.node(INVITE)?.actions).toEqual([]);

    as('leo', 'child');
    const child = await loadMap();
    expect(child.node(INVITE)).toBeUndefined();
    expect(child.nodes.flatMap((n) => n.actions).every((a) => a.type === 'open_bot')).toBe(true);
  });
});

describe('revoking an invite', () => {
  it('a parent revokes a pending invite, once', async () => {
    expect(await revokeFamilyInviteAction(INVITE)).toEqual({ ok: true });
    expect(inviteRow(INVITE)?.status).toBe('revoked');
    expect(await revokeFamilyInviteAction(INVITE)).toEqual({ ok: false, error: 'accessMap.inviteNoLongerPending' });
    expect((await loadMap()).node(INVITE)).toBeUndefined();
  });

  it('another member cannot, from the action or through the map\'s generic route', async () => {
    as('leo', 'child');
    expect(await revokeFamilyInviteAction(INVITE)).toEqual({ ok: false, error: 'errors.thatChangeWasNotSaved' });
    expect(await revokeAccessAction('invites', INVITE)).toEqual({ ok: false, error: 'errors.thatChangeWasNotSaved' });
    // The generic route is a parent's (or a grant's owner's): an adult is neither for an invite.
    as('pat', 'adult');
    expect(await revokeFamilyInviteAction(INVITE)).toEqual({ ok: false, error: 'errors.thatChangeWasNotSaved' });
    expect(await revokeAccessAction('invites', INVITE)).toEqual({ ok: false, error: 'errors.thatChangeWasNotSaved' });
    expect(inviteRow(INVITE)?.status).toBe('pending');
  });

  it('never reaches another family\'s invite, or one already accepted', async () => {
    expect(await revokeFamilyInviteAction(OTHER_FAMILYS_INVITE)).toEqual({ ok: false, error: 'accessMap.inviteNoLongerPending' });
    expect(await revokeFamilyInviteAction(ACCEPTED_INVITE)).toEqual({ ok: false, error: 'accessMap.inviteNoLongerPending' });
    expect(inviteRow(OTHER_FAMILYS_INVITE)?.status).toBe('pending');
    expect(inviteRow(ACCEPTED_INVITE)?.status).toBe('accepted');
  });
});

describe('providers', () => {
  it('a provider that throws is reported unavailable while the rest still load', async () => {
    plugIn({ id: 'family-links', ring: 'extended', kinds: ['family_link'], list: async () => { throw new Error('table missing'); } });
    const map = await loadMap();
    expect(map.unavailable).toEqual(['family-links']);
    expect(map.nodes.map((n) => n.id)).toEqual(expect.arrayContaining(['sam', 'pat', 'leo', 'nana', 'jo', INVITE]));
    // It is still a kind the family has, just not readable now: not "coming soon".
    expect(map.supplied).toContain('family_link');
  });

  it('a node that is not well formed is dropped, not drawn', async () => {
    plugIn({
      id: 'test-grants', ring: 'temporary', kinds: ['helper_grant'],
      list: async () => [
        { id: 'h1', ring: 'temporary', kind: 'helper_grant', label: 'Babysitter', status: 'active', expiresAt: future(1), actions: [] },
        { id: 'h2', ring: 'nowhere', kind: 'helper_grant', label: 'Lost', status: 'active', actions: [] } as never,
      ],
    });
    const map = await loadMap();
    expect(map.node('h1')).toMatchObject({ providerId: 'test-grants', ring: 'temporary' });
    expect(map.node('h2')).toBeUndefined();
  });

  it('the registered providers are the members, the invites and the helper passes', () => {
    expect(ACCESS_PROVIDERS.map((p) => p.id)).toEqual(['members', 'invites', 'helpers']);
  });

  it('an unknown provider id is refused, and so is an edit its provider does not offer', async () => {
    const refused = { ok: false, error: 'errors.thatChangeWasNotSaved' };
    expect(await revokeAccessAction('nobody', 'x')).toEqual(refused);
    expect(await changeAccessExpiryAction('nobody', 'x', future(2))).toEqual(refused);
    // The members provider has no generic edits: members change through the family's own actions.
    expect(await revokeAccessAction('members', 'pat')).toEqual(refused);
    expect(await changeAccessExpiryAction('members', 'pat', future(2))).toEqual(refused);
  });

  it('a known provider\'s edit reaches it for a parent or the grant\'s owner, and nobody else', async () => {
    const revoke = vi.fn(async () => ({ ok: true as const }));
    const changeExpiry = vi.fn(async () => ({ ok: false as const, reason: 'no_longer_pending' as const }));
    plugIn({
      id: 'test-grants', ring: 'temporary', kinds: ['helper_grant'], list: async () => [],
      isOwner: async (ctx, nodeId) => ctx.viewerMemberId === 'pat' && nodeId === 'pats-sitter',
      revoke, changeExpiry,
    });

    expect(await revokeAccessAction('test-grants', 'any-grant')).toEqual({ ok: true });
    expect(revoke).toHaveBeenLastCalledWith(expect.objectContaining({ familyId: FAMILY, viewerRole: 'parent', viewerUserId: state.viewer.userId }), 'any-grant');
    expect(await changeAccessExpiryAction('test-grants', 'any-grant', future(3))).toEqual({ ok: false, error: 'accessMap.noLongerActive' });
    expect(await changeAccessExpiryAction('test-grants', 'any-grant', '2020-01-01T00:00:00.000Z')).toEqual({ ok: false, error: 'accessMap.pickATimeToCome' });

    as('pat', 'adult');
    expect(await revokeAccessAction('test-grants', 'pats-sitter')).toEqual({ ok: true });
    revoke.mockClear();
    expect(await revokeAccessAction('test-grants', 'someone-elses')).toEqual({ ok: false, error: 'errors.thatChangeWasNotSaved' });
    expect(revoke).not.toHaveBeenCalled();
  });
});
