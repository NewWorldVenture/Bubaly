// The signed-in context (useApp) a preview screen renders inside: one fixture
// family with three members, the viewer a parent. Override any field per
// screen with `app: { ... }`. Fixture data for owner previews only.
import type { AppContextValue } from '@/components/app/app-context';
import type { Tables } from '@/lib/database.types';

const stamps = { created_at: '2026-01-05T15:00:00.000Z', updated_at: '2026-12-01T15:00:00.000Z' };
export const FIXTURE_FAMILY_ID = 'fixture-family';
export const FIXTURE_USER_ID = 'fixture-user-parent';

export const fixtureFamily: Tables<'families'> = {
  id: FIXTURE_FAMILY_ID, name: 'The Rivera family', avatar_url: null, cover_url: null, address: null,
  family_code: null, timezone: 'America/New_York', trial_ends_at: null, closed_at: null, created_by: FIXTURE_USER_ID, ...stamps,
};

function member(id: string, display_name: string, role: Tables<'family_members'>['role'], color: string, user_id: string | null): Tables<'family_members'> {
  return { id, family_id: FIXTURE_FAMILY_ID, user_id, role, display_name, color, birthday: null, email: null, phone: null, avatar_url: null, is_active: true, onboarding_key: null, ...stamps };
}

export const fixtureMembers: Tables<'family_members'>[] = [
  member('fixture-member-maya', 'Maya', 'parent', '#7c3aed', FIXTURE_USER_ID),
  member('fixture-member-sam', 'Sam', 'parent', '#2563eb', 'fixture-user-sam'),
  member('fixture-member-leo', 'Leo', 'child', '#f59e0b', null),
];

export const fixtureApp: AppContextValue = {
  userId: FIXTURE_USER_ID,
  userEmail: 'maya@example.com',
  familyId: FIXTURE_FAMILY_ID,
  family: fixtureFamily,
  role: 'parent',
  families: [{ familyId: FIXTURE_FAMILY_ID, name: fixtureFamily.name }],
  isSuperAdmin: false,
  defaultDashboard: 'family',
  planLevel: 2,
  featureTiers: {},
  unreadMessages: 0,
  members: fixtureMembers,
  selfMember: fixtureMembers[0],
  refreshMembers: async () => {},
};
