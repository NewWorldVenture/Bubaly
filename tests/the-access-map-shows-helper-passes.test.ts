/**
 * Helper passes on the family access map (lib/access-map/helper-passes.ts),
 * driven through the real access actions and the helpers page's actions
 * against the in-memory database:
 *   - a manager sees this family's passes that are on, still to come, or ended
 *     in the last week, on the temporary ring, with the kind of helper, the
 *     children, the card's sections and the window; nobody else sees any;
 *   - the pass's state maps to the map's status (on, upcoming, ended);
 *   - nothing on the map carries the link's hash, the code word, the helper's
 *     contact details or the parent's note;
 *   - switching off and moving the end later are offered to managers only, on
 *     open passes only, and go through the same write as the helpers page.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInMemorySupabase, type InMemorySupabase } from './helpers/in-memory-supabase';

const FAMILY = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
const OTHER_FAMILY = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const LEO = 'c1111111-1111-4111-8111-111111111111';
const MIA = 'c2222222-2222-4222-8222-222222222222';
const STRANGER_CHILD = 'c3333333-3333-4333-8333-333333333333';

const ACTIVE = 'b1111111-1111-4111-8111-111111111111';
const UPCOMING = 'b2222222-2222-4222-8222-222222222222';
const ENDED_RECENTLY = 'b3333333-3333-4333-8333-333333333333';
const REVOKED_RECENTLY = 'b4444444-4444-4444-8444-444444444444';
const ENDED_LONG_AGO = 'b5555555-5555-4555-8555-555555555555';
const ENDED_BY_HELPER = 'b6666666-6666-4666-8666-666666666666';
const OTHER_FAMILYS = 'b7777777-7777-4777-8777-777777777777';

const SECRET_HASH = 'aaaabbbbccccddddeeeeffff0000111122223333444455556666777788889999';
const CODE_WORD = 'pineapple-sky';
const CONTACT = 'sitter@example.com';
const NOTE = 'Leave the porch light on';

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
// The key, with its values, so a test can see what a label was built from.
vi.mock('@/lib/i18n/server', () => ({
  getTranslations: async () => (key: string, params?: Record<string, string | number>) =>
    (params ? `${key}(${Object.entries(params).map(([k, v]) => `${k}=${v}`).join(',')})` : key),
}));
vi.mock('@/lib/server/audit', () => ({ logAudit: async () => {} }));
vi.mock('next/cache', () => ({ revalidatePath: () => {} }));

const { getAccessMapAction, revokeAccessAction, changeAccessExpiryAction } = await import('@/app/(app)/family/access-actions');
const { revokeHelperPassAction, extendHelperPassAction } = await import('@/app/(app)/dashboard/helpers/actions');
const { ACCESS_PROVIDERS } = await import('@/lib/access-map/providers');
const { helperPassAccessProvider, HELPER_PASS_MAP_COLUMNS, statusForPass } = await import('@/lib/access-map/helper-passes');
const { TEMPLATE_SPECS } = await import('@/lib/helpers/templates');

let db: InMemorySupabase;
const as = (memberId: string, role: string) => { state.viewer = { ...state.viewer, memberId, role }; };
const at = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();
const pass = (id: string) => db.table('helper_passes').find((row) => row.id === id)!;
const events = (id: string) => db.table('helper_pass_events').filter((row) => row.pass_id === id).map((row) => row.kind);

async function loadMap() {
  const res = await getAccessMapAction();
  const helpers = res.nodes.filter((n) => n.providerId === 'helpers');
  const node = (id: string) => helpers.find((n) => n.id === id);
  return { ...res, helpers, node };
}

function row(id: string, over: Record<string, unknown>) {
  return {
    id, family_id: FAMILY, template: 'babysitter', helper_name: 'Sitter', helper_contact: CONTACT,
    covered_member_ids: [LEO], sections: ['children', 'allergies', 'emergency'],
    starts_at: at(-1), ends_at: at(3), token_hash: SECRET_HASH, code_word: CODE_WORD, parent_note: NOTE,
    revoked_at: null, ended_by_helper_at: null, created_at: at(-2), last_opened_at: null,
    ...over,
  };
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  db = createInMemorySupabase({ userId: state.viewer.userId });
  state.db = db;
  as('sam', 'parent');
  db.seed('family_members', [
    { id: 'sam', family_id: FAMILY, user_id: state.viewer.userId, role: 'parent', is_active: true, display_name: 'Sam' },
    { id: 'pat', family_id: FAMILY, user_id: '33333333-3333-4333-8333-333333333333', role: 'adult', is_active: true, display_name: 'Pat' },
    { id: 'tia', family_id: FAMILY, user_id: null, role: 'teen', is_active: true, display_name: 'Tia' },
    { id: LEO, family_id: FAMILY, user_id: null, role: 'child', is_active: true, display_name: 'Leo' },
    { id: MIA, family_id: FAMILY, user_id: null, role: 'child', is_active: true, display_name: 'Mia' },
    { id: STRANGER_CHILD, family_id: OTHER_FAMILY, user_id: null, role: 'child', is_active: true, display_name: 'Not ours' },
  ]);
  db.seed('helper_passes', [
    row(ACTIVE, { helper_name: 'Evening sitter', covered_member_ids: [LEO, MIA], sections: ['children', 'allergies', 'bedtime', 'emergency', 'wifi'] }),
    row(UPCOMING, { template: 'grandparent', helper_name: 'Weekend grandparent', starts_at: at(48), ends_at: at(96) }),
    row(ENDED_RECENTLY, { template: 'tutor', helper_name: 'Maths tutor', starts_at: at(-50), ends_at: at(-48) }),
    row(REVOKED_RECENTLY, { template: 'house_sitter', helper_name: 'House sitter', covered_member_ids: [], sections: ['emergency', 'house_notes', 'pets'], starts_at: at(-30), ends_at: at(120), revoked_at: at(-24) }),
    row(ENDED_LONG_AGO, { helper_name: 'Old sitter', starts_at: at(-245), ends_at: at(-240) }),
    row(ENDED_BY_HELPER, { helper_name: 'Left early', starts_at: at(-75), ends_at: at(-60), ended_by_helper_at: at(-72) }),
    row(OTHER_FAMILYS, { family_id: OTHER_FAMILY, helper_name: 'Someone else\'s sitter', covered_member_ids: [STRANGER_CHILD] }),
  ]);
});
afterEach(() => vi.restoreAllMocks());

describe('helper passes on the map', () => {
  it('is registered as a provider of time-limited helper grants', () => {
    expect(ACCESS_PROVIDERS).toContain(helperPassAccessProvider);
    expect(helperPassAccessProvider).toMatchObject({ id: 'helpers', ring: 'temporary', kinds: ['helper_grant'] });
  });

  it('lists only this family\'s passes that are on, to come, or ended in the last week', async () => {
    const map = await loadMap();
    expect(map.unavailable).toEqual([]);
    expect(map.supplied).toContain('helper_grant');
    expect(map.helpers.map((n) => n.id).sort()).toEqual([ACTIVE, UPCOMING, ENDED_RECENTLY, REVOKED_RECENTLY, ENDED_BY_HELPER].sort());
    expect(map.node(OTHER_FAMILYS)).toBeUndefined();
    expect(map.node(ENDED_LONG_AGO)).toBeUndefined();
    for (const node of map.helpers) expect(node).toMatchObject({ ring: 'temporary', kind: 'helper_grant' });
  });

  it('shows the kind of helper, the children, the card\'s sections and the window', async () => {
    const map = await loadMap();
    const active = map.node(ACTIVE)!;
    expect(active.label).toBe('Evening sitter');
    expect(active.sublabel).toBe('accessMap.helperFor(kind=helpers.templateBabysitter,names=Leo, Mia)');
    expect(active.scope).toEqual(['helpers.sectionChildren', 'helpers.sectionAllergies', 'helpers.sectionBedtime', 'helpers.sectionEmergency', 'helpers.sectionWifi']);
    expect(active.startsAt).toBe(pass(ACTIVE).starts_at);
    expect(active.expiresAt).toBe(pass(ACTIVE).ends_at);
    // A house sitter looks after no children: the kind alone, and that it was switched off.
    expect(map.node(REVOKED_RECENTLY)!.sublabel).toBe('helpers.templateHouseSitter · helpers.stateRevoked');
  });

  it('maps each pass state to the map\'s status, and a closed pass ends when it was closed', async () => {
    expect(statusForPass('active')).toBe('active');
    expect(statusForPass('scheduled')).toBe('pending');
    expect(statusForPass('ended')).toBe('expired');
    expect(statusForPass('revoked')).toBe('expired');

    const map = await loadMap();
    expect(map.node(ACTIVE)!.status).toBe('active');
    expect(map.node(UPCOMING)!.status).toBe('pending');
    expect(map.node(ENDED_RECENTLY)!.status).toBe('expired');
    expect(map.node(REVOKED_RECENTLY)).toMatchObject({ status: 'expired', expiresAt: pass(REVOKED_RECENTLY).revoked_at });
    expect(map.node(ENDED_BY_HELPER)).toMatchObject({ status: 'expired', expiresAt: pass(ENDED_BY_HELPER).ended_by_helper_at });
  });

  it('never carries the link\'s hash, the code word, the contact details or the parent\'s note', async () => {
    for (const column of ['token_hash', 'code_word', 'helper_contact', 'parent_note']) {
      expect(HELPER_PASS_MAP_COLUMNS).not.toContain(column);
    }
    const map = await loadMap();
    const drawn = JSON.stringify(map);
    for (const secret of [SECRET_HASH, CODE_WORD, CONTACT, NOTE]) expect(drawn).not.toContain(secret);
    for (const node of map.helpers) {
      expect(Object.keys(node)).not.toEqual(expect.arrayContaining(['token_hash']));
      expect(Object.keys(node)).not.toEqual(expect.arrayContaining(['code_word']));
    }
  });

  it('offers a manager a new end and switching off, on open passes only', async () => {
    for (const [memberId, role] of [['sam', 'parent'], ['pat', 'adult']] as const) {
      as(memberId, role);
      const map = await loadMap();
      for (const id of [ACTIVE, UPCOMING]) {
        expect(map.node(id)!.actions.map((a) => a.type), `${role} ${id}`).toEqual(['change_expiry', 'revoke_grant']);
      }
      for (const id of [ENDED_RECENTLY, REVOKED_RECENTLY, ENDED_BY_HELPER]) expect(map.node(id)!.actions, `${role} ${id}`).toEqual([]);
    }
    const expiry = (await loadMap()).node(UPCOMING)!.actions.find((a) => a.type === 'change_expiry');
    const latest = new Date(Date.parse(pass(UPCOMING).starts_at as string) + TEMPLATE_SPECS.grandparent.maxMinutes * 60_000).toISOString();
    expect(expiry).toEqual({ type: 'change_expiry', providerId: 'helpers', nodeId: UPCOMING, current: pass(UPCOMING).ends_at, latest });
  });

  it('shows a teen, a child or a guest no helper passes at all', async () => {
    for (const [memberId, role] of [['tia', 'teen'], [LEO, 'child'], ['nana', 'guest'], ['jo', 'caregiver']] as const) {
      as(memberId, role);
      expect((await loadMap()).helpers, role).toEqual([]);
    }
  });
});

describe('changing a pass from the map', () => {
  it('a parent switches a pass off, once, through the helpers page\'s write', async () => {
    expect(await revokeAccessAction('helpers', ACTIVE)).toEqual({ ok: true });
    expect(pass(ACTIVE).revoked_at).toBeTruthy();
    expect(events(ACTIVE)).toEqual(['revoked']);
    expect(await revokeAccessAction('helpers', ACTIVE)).toEqual({ ok: false, error: 'accessMap.noLongerActive' });
    expect((await loadMap()).node(ACTIVE)).toMatchObject({ status: 'expired', actions: [] });
  });

  it('an adult who manages the family may too, as on the helpers page', async () => {
    as('pat', 'adult');
    expect(await revokeAccessAction('helpers', UPCOMING)).toEqual({ ok: true });
    expect(pass(UPCOMING).revoked_at).toBeTruthy();
  });

  it('a teen or a child cannot, from the map or the helpers page', async () => {
    const before = JSON.stringify(db.table('helper_passes'));
    for (const [memberId, role] of [['tia', 'teen'], [LEO, 'child']] as const) {
      as(memberId, role);
      expect(await revokeAccessAction('helpers', ACTIVE)).toEqual({ ok: false, error: 'errors.thatChangeWasNotSaved' });
      expect(await changeAccessExpiryAction('helpers', ACTIVE, at(4))).toEqual({ ok: false, error: 'errors.thatChangeWasNotSaved' });
      expect(await revokeHelperPassAction(ACTIVE)).toEqual({ ok: false, error: 'helpers.onlyParentsCanManage' });
      expect(await helperPassAccessProvider.isOwner!({ familyId: FAMILY, viewerMemberId: memberId, viewerRole: role, viewerUserId: 'x' }, ACTIVE)).toBe(false);
      expect(await helperPassAccessProvider.revoke!({ familyId: FAMILY, viewerMemberId: memberId, viewerRole: role, viewerUserId: 'x' }, ACTIVE))
        .toEqual({ ok: false, reason: 'not_allowed' });
    }
    expect(JSON.stringify(db.table('helper_passes'))).toBe(before);
    expect(db.table('helper_pass_events')).toHaveLength(0);
  });

  it('never reaches another family\'s pass', async () => {
    const endsAt = pass(OTHER_FAMILYS).ends_at;
    expect(await revokeAccessAction('helpers', OTHER_FAMILYS)).toEqual({ ok: false, error: 'accessMap.noLongerActive' });
    expect(await changeAccessExpiryAction('helpers', OTHER_FAMILYS, at(5))).toEqual({ ok: false, error: 'accessMap.notFound' });
    expect(pass(OTHER_FAMILYS)).toMatchObject({ revoked_at: null, ends_at: endsAt });
    as('pat', 'adult');
    expect(await helperPassAccessProvider.isOwner!({ familyId: FAMILY, viewerMemberId: 'pat', viewerRole: 'adult', viewerUserId: 'x' }, OTHER_FAMILYS)).toBe(false);
    expect(await revokeAccessAction('helpers', OTHER_FAMILYS)).toEqual({ ok: false, error: 'errors.thatChangeWasNotSaved' });
    expect(events(OTHER_FAMILYS)).toEqual([]);
  });

  it('moves the end later, up to the kind\'s longest, and refuses an earlier or too-late end', async () => {
    const later = at(5);
    expect(await changeAccessExpiryAction('helpers', ACTIVE, later)).toEqual({ ok: true });
    expect(pass(ACTIVE).ends_at).toBe(later);
    expect(events(ACTIVE)).toEqual(['extended']);

    // Earlier than it ends now: switch it off instead.
    expect(await changeAccessExpiryAction('helpers', ACTIVE, at(2))).toEqual({ ok: false, error: 'accessMap.notAValidChange' });
    // Past the longest a babysitter pass may run (24 hours from its start).
    expect(await changeAccessExpiryAction('helpers', ACTIVE, at(30))).toEqual({ ok: false, error: 'accessMap.notAValidChange' });
    // A pass always ends.
    expect(await changeAccessExpiryAction('helpers', ACTIVE, null)).toEqual({ ok: false, error: 'accessMap.notAValidChange' });
    expect(pass(ACTIVE).ends_at).toBe(later);

    // A switched-off pass stays as it is.
    expect(await changeAccessExpiryAction('helpers', REVOKED_RECENTLY, at(130))).toEqual({ ok: false, error: 'accessMap.noLongerActive' });
  });

  it('leaves the helpers page\'s own revoke and extend working the same way', async () => {
    const before = Date.parse(pass(ACTIVE).ends_at as string);
    expect(await extendHelperPassAction({ passId: ACTIVE, minutes: 60 })).toEqual({ ok: true });
    expect(Date.parse(pass(ACTIVE).ends_at as string)).toBe(before + 3_600_000);
    expect(await extendHelperPassAction({ passId: ENDED_BY_HELPER, minutes: 60 })).toEqual({ ok: false, error: 'helpers.cannotExtendClosed' });
    expect(await extendHelperPassAction({ passId: OTHER_FAMILYS, minutes: 60 })).toEqual({ ok: false, error: 'helpers.passNotFound' });
    // A tutor's pass runs at most 4 hours from its start; this one is long past that.
    expect(await extendHelperPassAction({ passId: ENDED_RECENTLY, minutes: 60 })).toEqual({ ok: false, error: 'helpers.alreadyAtLongest' });
    expect(await revokeHelperPassAction(ACTIVE)).toEqual({ ok: true });
    expect(await revokeHelperPassAction(ACTIVE)).toEqual({ ok: false, error: 'helpers.alreadyRevoked' });
    expect(events(ACTIVE)).toEqual(['extended', 'revoked']);
  });
});
