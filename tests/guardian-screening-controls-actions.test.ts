// Call-level tests for the two screening-control actions in
// app/(app)/guardian/actions.ts:
//
//   setMyKnownContactsPreferenceAction   an adult sets their OWN "known
//       contacts reach me directly". Not manager-gated: the gate is
//       guardian_set_my_known_contacts_preference (SECURITY DEFINER), which
//       finds the caller from auth.uid() and refuses a teen, child or guest.
//       The fake below answers that RPC the way the migration does, so these
//       cases pin what the action does with each answer; the SQL gate itself is
//       not something a unit test can pin.
//   setMemberScreeningControlsAction     a manager sets a member's preference
//       and, for a teen, whether unknown callers may connect. Manager-only, the
//       member must be in the family, and only the named columns change.
//
// Driven against the repository's real-table fake of PostgREST, with only the
// request seams stubbed, as in
// tests/guardian-actions-answer-each-role-as-the-household-allows.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInMemorySupabase, type InMemorySupabase, type Row } from './helpers/in-memory-supabase';

const mocks = vi.hoisted(() => ({
  requireUserContext: vi.fn(),
  revalidatePath: vi.fn(),
  db: null as unknown,
}));
vi.mock('@/lib/supabase/auth', () => ({ requireUserContext: mocks.requireUserContext }));
vi.mock('@/lib/supabase/server', () => ({
  createServer: async () => mocks.db,
  createServiceClient: () => mocks.db,
}));
vi.mock('@/lib/i18n/server', () => ({ getTranslations: async () => (key: string) => key }));
vi.mock('next/cache', () => ({ revalidatePath: mocks.revalidatePath }));

const { setMyKnownContactsPreferenceAction, setMemberScreeningControlsAction } = await import('@/app/(app)/guardian/actions');

const FAMILY_A = 'a0000000-0000-4000-8000-00000000000a';
const FAMILY_B = 'b0000000-0000-4000-8000-00000000000b';
const TEEN_A = 'a1000000-0000-4000-8000-000000000001';
const CHILD_A = 'a1000000-0000-4000-8000-000000000002';
const LEFT_A = 'a1000000-0000-4000-8000-000000000003';
const TEEN_B = 'b1000000-0000-4000-8000-000000000001';

type Role = 'parent' | 'adult' | 'teen' | 'child' | 'caregiver' | 'guest';
const ROLES: Role[] = ['parent', 'adult', 'teen', 'child', 'caregiver', 'guest'];
const MANAGERS: Role[] = ['parent', 'adult'];
const NON_MANAGERS: Role[] = ['teen', 'child', 'caregiver', 'guest'];
const SETS_OWN: Role[] = ['parent', 'adult', 'caregiver'];
const PARENT_DECIDES: Role[] = ['teen', 'child', 'guest'];
const memberOf = (role: Role) => `a6000000-0000-4000-8000-00000000000${ROLES.indexOf(role) + 1}`;
const userOf = (role: Role) => `a7000000-0000-4000-8000-00000000000${ROLES.indexOf(role) + 1}`;

const FORBIDDEN = { ok: false, error: 'actions.onlyAParentOrGuardian' };
const COULD_NOT_SAVE = { ok: false, error: 'guardianScreening.couldNotSaveScreening' };
const PARENT_SETS = { ok: false, error: 'guardianScreening.aParentSetsThis' };

let db: InMemorySupabase;
let caller: Role | null = null;

function signInAs(role: Role) {
  caller = role;
  mocks.requireUserContext.mockResolvedValue({
    user: { id: userOf(role), email: `${role}@example.com` },
    memberships: [],
    active: { familyId: FAMILY_A, family: { id: FAMILY_A, timezone: 'UTC' }, role, member: { id: memberOf(role), family_id: FAMILY_A } },
  });
}

/** 20261218160000's function: the caller's own active membership, never a teen, child or guest, one column. */
function setMyPreference(args: Record<string, unknown>, store: InMemorySupabase) {
  if (!caller || typeof args.p_value !== 'boolean' || !args.p_family_id) throw new Error('not allowed');
  const me = store.table('family_members').find((m) => m.family_id === args.p_family_id && m.user_id === userOf(caller!) && m.is_active === true);
  if (!me || me.role === 'teen' || me.role === 'child' || me.role === 'guest') throw new Error('not allowed');
  const profiles = store.table('guardian_member_profiles');
  const existing = profiles.find((p) => p.family_id === args.p_family_id && p.member_id === me.id);
  if (existing) existing.known_contacts_reach_directly = args.p_value;
  else profiles.push({ id: `p-${me.id}`, family_id: args.p_family_id, member_id: me.id, known_contacts_reach_directly: args.p_value, teen_unknown_callers_may_connect: false });
  return args.p_value;
}

const TABLES = ['guardian_member_profiles', 'guardian_audit_log', 'family_members'] as const;
const everything = () => structuredClone(Object.fromEntries(TABLES.map((t) => [t, db.table(t)])));
const profileOf = (memberId: string): Row | undefined => db.table('guardian_member_profiles').find((r) => r.member_id === memberId);
const auditActions = () => db.table('guardian_audit_log').map((r) => r.action);

beforeEach(() => {
  vi.clearAllMocks();
  caller = null;
  vi.spyOn(console, 'error').mockImplementation(() => {});
  db = createInMemorySupabase({
    uniques: { guardian_member_profiles: [['family_id', 'member_id']] },
    rpc: { guardian_set_my_known_contacts_preference: setMyPreference },
  });
  mocks.db = db;
  db.seed('families', [{ id: FAMILY_A, timezone: 'UTC' }, { id: FAMILY_B, timezone: 'UTC' }]);
  db.seed('family_members', [
    ...ROLES.map((role) => ({ id: memberOf(role), family_id: FAMILY_A, role, is_active: true, user_id: userOf(role) })),
    { id: TEEN_A, family_id: FAMILY_A, role: 'teen', is_active: true, display_name: 'Sky' },
    { id: CHILD_A, family_id: FAMILY_A, role: 'child', is_active: true, display_name: 'Mia' },
    { id: LEFT_A, family_id: FAMILY_A, role: 'teen', is_active: false, display_name: 'Ash' },
    { id: TEEN_B, family_id: FAMILY_B, role: 'teen', is_active: true, display_name: 'Theo' },
  ]);
  db.seed('guardian_member_profiles', [
    { id: 'a8000000-0000-4000-8000-000000000001', family_id: FAMILY_A, member_id: TEEN_A, guardian_phone: '+12025550101', ai_persona_name: 'Guardian', known_contacts_reach_directly: true, teen_unknown_callers_may_connect: false },
    { id: 'b8000000-0000-4000-8000-000000000001', family_id: FAMILY_B, member_id: TEEN_B, guardian_phone: '+12025550102', ai_persona_name: 'Guardian', known_contacts_reach_directly: true, teen_unknown_callers_may_connect: false },
  ]);
});
afterEach(() => vi.restoreAllMocks());

async function expectRefusedAndUntouched(call: () => Promise<unknown>, expected: unknown) {
  const before = everything();
  expect(await call()).toEqual(expected);
  expect(everything()).toEqual(before);
  expect(mocks.revalidatePath).not.toHaveBeenCalled();
}

describe('setMyKnownContactsPreferenceAction', () => {
  it.each(SETS_OWN)('a %s turns their own preference off and back on, audited', async (role) => {
    signInAs(role);
    expect(await setMyKnownContactsPreferenceAction(false)).toEqual({ ok: true, data: { value: false } });
    expect(profileOf(memberOf(role))).toMatchObject({ family_id: FAMILY_A, known_contacts_reach_directly: false });
    expect(await setMyKnownContactsPreferenceAction(true)).toEqual({ ok: true, data: { value: true } });
    expect(profileOf(memberOf(role))).toMatchObject({ known_contacts_reach_directly: true });
    expect(auditActions()).toEqual(['profile.known_contacts_preference_set', 'profile.known_contacts_preference_set']);
    expect(db.table('guardian_audit_log')[0]).toMatchObject({ family_id: FAMILY_A, actor_user_id: userOf(role), detail: { member_id: memberOf(role), known_contacts_reach_directly: false } });
    expect(mocks.revalidatePath).toHaveBeenCalledWith('/guardian/settings');
  });

  it('changes nobody else\'s preference', async () => {
    signInAs('parent');
    const others = structuredClone(db.table('guardian_member_profiles'));
    await setMyKnownContactsPreferenceAction(false);
    expect(db.table('guardian_member_profiles').filter((p) => p.member_id !== memberOf('parent'))).toEqual(others);
  });

  it.each(PARENT_DECIDES)('a %s is told a parent sets this, and nothing is written', async (role) => {
    signInAs(role);
    await expectRefusedAndUntouched(() => setMyKnownContactsPreferenceAction(false), PARENT_SETS);
  });

  it('the function\'s own refusal (42501) is said as "a parent sets this", not a generic failure', async () => {
    signInAs('adult');
    const refusing = new Proxy(db, {
      get(target, key, receiver) {
        if (key === 'rpc') return async () => ({ data: null, error: { code: '42501', message: 'not allowed', details: null, hint: null } });
        return Reflect.get(target, key, receiver);
      },
    });
    mocks.db = refusing;
    await expectRefusedAndUntouched(() => setMyKnownContactsPreferenceAction(false), PARENT_SETS);
  });

  it('any other failure is a failure, and an unconfirmed answer is not a success', async () => {
    signInAs('adult');
    const answering = (reply: { data: unknown; error: unknown }) => new Proxy(db, {
      get(target, key, receiver) {
        if (key === 'rpc') return async () => reply;
        return Reflect.get(target, key, receiver);
      },
    });
    mocks.db = answering({ data: null, error: { code: 'XX000', message: 'boom', details: null, hint: null } });
    await expectRefusedAndUntouched(() => setMyKnownContactsPreferenceAction(false), COULD_NOT_SAVE);
    mocks.db = answering({ data: true, error: null });
    await expectRefusedAndUntouched(() => setMyKnownContactsPreferenceAction(false), COULD_NOT_SAVE);
  });

  it('refuses a value that is not a boolean', async () => {
    signInAs('parent');
    await expectRefusedAndUntouched(() => setMyKnownContactsPreferenceAction('false' as unknown as boolean), COULD_NOT_SAVE);
  });
});

describe('setMemberScreeningControlsAction', () => {
  it.each(MANAGERS)('a %s sets a teen\'s controls, one column at a time, audited', async (role) => {
    signInAs(role);
    expect(await setMemberScreeningControlsAction({ memberId: TEEN_A, teenUnknownCallersMayConnect: true })).toEqual({ ok: true });
    expect(profileOf(TEEN_A)).toMatchObject({ known_contacts_reach_directly: true, teen_unknown_callers_may_connect: true, guardian_phone: '+12025550101' });
    expect(await setMemberScreeningControlsAction({ memberId: TEEN_A, knownContactsReachDirectly: false })).toEqual({ ok: true });
    expect(profileOf(TEEN_A)).toMatchObject({ known_contacts_reach_directly: false, teen_unknown_callers_may_connect: true, guardian_phone: '+12025550101', ai_persona_name: 'Guardian' });
    expect(auditActions()).toEqual(['profile.screening_controls_set', 'profile.screening_controls_set']);
    expect(db.table('guardian_audit_log')[0]).toMatchObject({
      family_id: FAMILY_A, actor_user_id: userOf(role), actor: 'parent',
      detail: { member_id: TEEN_A, teen_unknown_callers_may_connect: true },
    });
    expect(db.table('guardian_audit_log')[0].detail).not.toHaveProperty('known_contacts_reach_directly');
    expect(mocks.revalidatePath).toHaveBeenCalledWith('/guardian/settings');
  });

  it('gives a child with no profile row one, with the change and the defaults', async () => {
    signInAs('parent');
    expect(await setMemberScreeningControlsAction({ memberId: CHILD_A, knownContactsReachDirectly: false })).toEqual({ ok: true });
    expect(profileOf(CHILD_A)).toMatchObject({ family_id: FAMILY_A, member_id: CHILD_A, known_contacts_reach_directly: false });
    expect(profileOf(CHILD_A)).not.toHaveProperty('teen_unknown_callers_may_connect', true);
  });

  it('leaves the other household alone', async () => {
    signInAs('parent');
    const before = structuredClone(db.table('guardian_member_profiles').filter((p) => p.family_id === FAMILY_B));
    await setMemberScreeningControlsAction({ memberId: TEEN_A, knownContactsReachDirectly: false, teenUnknownCallersMayConnect: true });
    expect(db.table('guardian_member_profiles').filter((p) => p.family_id === FAMILY_B)).toEqual(before);
  });

  it.each(NON_MANAGERS)('a %s is refused and nothing changes', async (role) => {
    signInAs(role);
    await expectRefusedAndUntouched(() => setMemberScreeningControlsAction({ memberId: TEEN_A, teenUnknownCallersMayConnect: true }), FORBIDDEN);
    // A teen cannot turn on their own unknown callers either.
    await expectRefusedAndUntouched(() => setMemberScreeningControlsAction({ memberId: memberOf(role), knownContactsReachDirectly: false }), FORBIDDEN);
  });

  it('another family\'s member, a removed member and an unknown id are not found, and nothing changes', async () => {
    signInAs('parent');
    const notFound = { ok: false, error: 'actions.familyMemberNotFound' };
    await expectRefusedAndUntouched(() => setMemberScreeningControlsAction({ memberId: TEEN_B, teenUnknownCallersMayConnect: true }), notFound);
    await expectRefusedAndUntouched(() => setMemberScreeningControlsAction({ memberId: LEFT_A, teenUnknownCallersMayConnect: true }), notFound);
    await expectRefusedAndUntouched(() => setMemberScreeningControlsAction({ memberId: 'c1000000-0000-4000-8000-000000000001', knownContactsReachDirectly: false }), notFound);
  });

  it('a call that names no control writes nothing', async () => {
    signInAs('parent');
    await expectRefusedAndUntouched(() => setMemberScreeningControlsAction({ memberId: TEEN_A }), COULD_NOT_SAVE);
    await expectRefusedAndUntouched(
      () => setMemberScreeningControlsAction({ memberId: TEEN_A, knownContactsReachDirectly: 'no' as unknown as boolean }),
      COULD_NOT_SAVE,
    );
  });

  it('a write that comes back with no row is not reported as saved', async () => {
    signInAs('parent');
    const filtering = new Proxy(db, {
      get(target, key, receiver) {
        if (key !== 'from') return Reflect.get(target, key, receiver);
        return (table: string) => {
          const builder = target.from(table);
          if (table !== 'guardian_member_profiles') return builder;
          // RLS filters a refused write: no error, no rows.
          return { upsert: () => ({ select: async () => ({ data: [], error: null }) }) };
        };
      },
    });
    mocks.db = filtering;
    await expectRefusedAndUntouched(() => setMemberScreeningControlsAction({ memberId: TEEN_A, knownContactsReachDirectly: false }), COULD_NOT_SAVE);
  });
});
