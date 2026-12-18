// components/dashboard/personal-dashboard.tsx — the signed-in member's own
// dashboard (app/(app)/dashboard/page.tsx renders it unless ?view=family). It
// is a SERVER component and every control on it is a link: the four stat
// tiles, the "Family Dashboard" switch in the header, each panel's "View all"
// style link, and the four quick actions. Which tiles and which third panel
// show depends on the role, so each role a panel belongs to is rendered here.
//
// The REAL component, awaited and expanded with tests/helpers/module-harness.tsx
// over an in-memory database; only the module boundaries are mocked (the
// Supabase server client, the request's locale, next/link, and the two
// presentational children that read the browser).
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import type { ReactNode } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/database.types';
import type { UserContext } from '@/lib/supabase/auth';
import type { MemberRole } from '@/lib/constants/roles';
import { getMessages } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { localeOrDefault } from '@/lib/i18n/locales';
import { createInMemorySupabase } from './helpers/in-memory-supabase';
import { createHookSlots } from './helpers/hook-slots';
import { allByName, byName, expand, nodes, text, type Node } from './helpers/module-harness';

const h = vi.hoisted(() => ({ db: null as unknown }));
// The calendar half of the page has its own suite
// (tests/personal-dashboard-calendar-boundary.test.ts); its archive path is
// taken here so this file reads only the chore, reward and member rows.
vi.mock('@/lib/calendar/source-capability', () => ({ CALENDAR_SOURCE_ARCHIVE_ENABLED: true }));
vi.mock('@/lib/supabase/server', () => ({ createServer: async () => h.db }));
vi.mock('@/lib/i18n/server', () => ({
  getTranslations: async () => (key: string, params?: Record<string, string | number>) => translate(getMessages('en-US'), key, params),
  getLocaleContext: async () => ({ locale: localeOrDefault('en-US') }),
}));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('@/components/dashboard/dashboard-weather', () => ({ DashboardWeather: () => null }));
vi.mock('@/components/ui/avatar', () => ({ Avatar: () => null }));

const { PersonalDashboard } = await import('@/components/dashboard/personal-dashboard');

const FAMILY = '10000000-0000-4000-8000-000000000001';
const PARENT = '20000000-0000-4000-8000-000000000001';
const KID = '20000000-0000-4000-8000-000000000002';
const CAREGIVER = '20000000-0000-4000-8000-000000000003';
const NAMES: Record<string, string> = { [PARENT]: 'Ada Lovelace', [KID]: 'Bo', [CAREGIVER]: 'Cleo' };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-13T15:00:00Z'));
  const db = createInMemorySupabase<SupabaseClient<Database>>();
  h.db = db;
  db.seed('family_members', [
    { id: PARENT, family_id: FAMILY, display_name: 'Ada Lovelace', color: null, role: 'parent', is_active: true, created_at: '2026-01-01T00:00:00Z' },
    { id: KID, family_id: FAMILY, display_name: 'Bo', color: null, role: 'child', is_active: true, created_at: '2026-01-02T00:00:00Z' },
    { id: CAREGIVER, family_id: FAMILY, display_name: 'Cleo', color: null, role: 'caregiver', is_active: true, created_at: '2026-01-03T00:00:00Z' },
  ]);
  db.seed('chores', [
    { id: 'chore-dishes', family_id: FAMILY, title: 'Unload the dishwasher', points: 15 },
    { id: 'chore-bins', family_id: FAMILY, title: 'Take out the bins', points: 5 },
  ]);
  db.seed('chore_assignments', [
    // Two open for the kid, one submitted by the kid (waits on a parent), and
    // three approved for the kid: 15 + 15 + 5 points.
    { id: 'as-1', family_id: FAMILY, member_id: KID, chore_id: 'chore-dishes', status: 'todo', due_at: null, points_awarded: null, submitted_at: null },
    { id: 'as-2', family_id: FAMILY, member_id: KID, chore_id: 'chore-bins', status: 'in_progress', due_at: null, points_awarded: null, submitted_at: null },
    { id: 'as-3', family_id: FAMILY, member_id: KID, chore_id: 'chore-bins', status: 'submitted', due_at: null, points_awarded: null, submitted_at: '2026-10-13T12:00:00Z' },
    { id: 'as-4', family_id: FAMILY, member_id: KID, chore_id: 'chore-dishes', status: 'approved', due_at: null, points_awarded: 15, submitted_at: null },
    { id: 'as-5', family_id: FAMILY, member_id: KID, chore_id: 'chore-dishes', status: 'approved', due_at: null, points_awarded: 15, submitted_at: null },
    { id: 'as-6', family_id: FAMILY, member_id: KID, chore_id: 'chore-bins', status: 'approved', due_at: null, points_awarded: 5, submitted_at: null },
    // One open and one done for the caregiver.
    { id: 'as-7', family_id: FAMILY, member_id: CAREGIVER, chore_id: 'chore-dishes', status: 'todo', due_at: null, points_awarded: null, submitted_at: null },
    { id: 'as-8', family_id: FAMILY, member_id: CAREGIVER, chore_id: 'chore-bins', status: 'done', due_at: null, points_awarded: 5, submitted_at: null },
  ]);
  db.seed('reward_redemptions', [
    { id: 'red-1', family_id: FAMILY, member_id: KID, cost_points: 10, status: 'approved' },
  ]);
  db.seed('rewards', [
    { id: 'rw-1', family_id: FAMILY, title: 'Ice cream trip', cost_points: 20, redeemed_by: null },
  ]);
});
afterEach(() => { vi.useRealTimers(); });

async function dashboard(role: MemberRole, memberId: string, timezone = 'America/New_York'): Promise<ReactNode> {
  const ctx = {
    user: { id: '30000000-0000-4000-8000-000000000001', email: null },
    memberships: [],
    active: {
      familyId: FAMILY, family: { id: FAMILY, timezone }, role,
      member: { id: memberId, user_id: '30000000-0000-4000-8000-000000000001', display_name: NAMES[memberId], color: null },
    },
  };
  const element = await PersonalDashboard({ ctx: ctx as unknown as UserContext });
  return expand(element, createHookSlots());
}

const links = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'a');
/** The panel (its card) whose h2 reads `heading`. */
function panel(tree: ReactNode, heading: string): Node {
  const cards = nodes(tree).filter((node) => node.type === 'div' && String(node.props.className).includes('rounded-2xl')
    && nodes(node.props.children as ReactNode).some((child) => child.type === 'h2' && text(child).trim() === heading));
  expect(cards).toHaveLength(1);
  return cards[0];
}
/** A stat tile: one link holding its value then its label. */
function tile(tree: ReactNode, label: string): Node {
  const found = links(tree).filter((node) => {
    const ps = nodes(node).filter((child) => child.type === 'p');
    return ps.length === 2 && text(ps[1]) === label;
  });
  expect(found).toHaveLength(1);
  return found[0];
}
const tileValue = (node: Node) => text(nodes(node).filter((child) => child.type === 'p')[0]);

describe('the personal dashboard', () => {
  it('CONTROL-34AAF42E9380 each stat tile is one link, named by its value and label, to the page that count comes from, for every role', async () => {
    const kid = await dashboard('child', KID);
    expect(tile(kid, 'My Open Tasks').props.href).toBe('/dashboard/chores');
    expect(tileValue(tile(kid, 'My Open Tasks'))).toBe('2');
    expect(byName(kid, '2My Open Tasks', 'a')).toBe(tile(kid, 'My Open Tasks'));
    expect(tile(kid, 'My Events Today').props.href).toBe('/dashboard/calendar');
    expect(tile(kid, 'Points Earned').props.href).toBe('/dashboard/chores');
    expect(tileValue(tile(kid, 'Points Earned'))).toBe('35');
    expect(tile(kid, 'Tasks Done').props.href).toBe('/dashboard/chores');
    expect(tileValue(tile(kid, 'Tasks Done'))).toBe('3');
    expect(allByName(kid, /Needs Approval|Family Members/, 'a')).toHaveLength(0);

    const parent = await dashboard('parent', PARENT);
    expect(tile(parent, 'Needs Approval').props.href).toBe('/dashboard/chores');
    expect(tileValue(tile(parent, 'Needs Approval'))).toBe('1');
    expect(tile(parent, 'Family Members').props.href).toBe('/dashboard/settings#members');
    expect(tileValue(tile(parent, 'Family Members'))).toBe('3');
    expect(allByName(parent, /Points Earned/, 'a')).toHaveLength(0);

    const caregiver = await dashboard('caregiver', CAREGIVER);
    expect(tile(caregiver, 'My Open Tasks').props.href).toBe('/dashboard/chores');
    expect(tileValue(tile(caregiver, 'My Open Tasks'))).toBe('1');
    expect(tile(caregiver, 'Tasks Done').props.href).toBe('/dashboard/chores');
    expect(tileValue(tile(caregiver, 'Tasks Done'))).toBe('1');
    expect(tile(caregiver, 'Coming Up').props.href).toBe('/dashboard/calendar');
    expect(allByName(caregiver, /Needs Approval|Points Earned/, 'a')).toHaveLength(0);
  });

  it('CONTROL-3E77F068D4F6 the header Family Dashboard link switches to the family view of the same route', async () => {
    const tree = await dashboard('caregiver', CAREGIVER);
    const header = nodes(tree).find((node) => node.type === 'div' && nodes(node.props.children as ReactNode).some((c) => c.type === 'h1'));
    expect(header).toBeDefined();
    const family = byName(header!, 'Family Dashboard', 'a');
    expect(family.props.href).toBe('/dashboard?view=family');
    expect(text(tree)).toContain('Hey there, Cleo');
  });

  it('CONTROL-C0E086F017F0 the My Day Calendar link opens the calendar', async () => {
    const tree = await dashboard('caregiver', CAREGIVER);
    const myDay = panel(tree, 'My Day');
    const link = byName(myDay, 'Calendar', 'a');
    expect(link.props.href).toBe('/dashboard/calendar');
    expect(links(myDay)).toHaveLength(1);
  });

  it('CONTROL-C91FB3371722 the My Tasks View all link opens the chores page that lists the open tasks shown', async () => {
    const tree = await dashboard('caregiver', CAREGIVER);
    const tasks = panel(tree, 'My Tasks');
    const link = byName(tasks, 'View all', 'a');
    expect(link.props.href).toBe('/dashboard/chores');
    expect(text(tasks)).toContain('Unload the dishwasher');

    const kid = await dashboard('child', KID);
    const chores = panel(kid, 'My Chores');
    expect(byName(chores, 'View all', 'a').props.href).toBe('/dashboard/chores');
    expect(text(chores)).toContain('Take out the bins');
  });

  it('CONTROL-03195DDF3757 a manager\'s Review link opens the chores page where the submitted chore is approved', async () => {
    const tree = await dashboard('parent', PARENT);
    const approvals = panel(tree, 'Needs Your Approval');
    const link = byName(approvals, 'Review', 'a');
    expect(link.props.href).toBe('/dashboard/chores');
    expect(text(approvals)).toContain('Take out the bins');
    expect(text(approvals)).toContain('Bo submitted');
    // Only a manager gets the panel.
    expect(nodes(await dashboard('caregiver', CAREGIVER)).some((n) => n.type === 'h2' && text(n).includes('Needs Your Approval'))).toBe(false);
  });

  it('CONTROL-9C8BEC4C9D06 a kid\'s My Rewards Chores link opens the chores page, beside the points they can spend', async () => {
    const tree = await dashboard('child', KID);
    const rewards = panel(tree, 'My Rewards');
    const link = byName(rewards, 'Chores', 'a');
    expect(link.props.href).toBe('/dashboard/chores');
    // 35 earned less 10 spent.
    expect(text(rewards)).toContain('You have 25 points to spend');
    expect(text(rewards)).toContain('Ice cream trip');
  });

  it('CONTROL-4A7B1A123C00 the Coming Up View all link opens the calendar for a member who is neither a manager nor a kid', async () => {
    const tree = await dashboard('caregiver', CAREGIVER);
    const coming = panel(tree, 'Coming Up');
    const link = byName(coming, 'View all', 'a');
    expect(link.props.href).toBe('/dashboard/calendar');
    expect(nodes(await dashboard('parent', PARENT)).some((n) => n.type === 'h2' && text(n).trim() === 'Coming Up')).toBe(false);
  });

  it('CONTROL-932952F9E04B the quick actions are four named links to chores, calendar, assistant and the family view', async () => {
    const tree = await dashboard('caregiver', CAREGIVER);
    expect(byName(tree, 'Tasks & Chores', 'a').props.href).toBe('/dashboard/chores');
    expect(byName(tree, 'My Calendar', 'a').props.href).toBe('/dashboard/calendar');
    expect(byName(tree, 'AI Assistant', 'a').props.href).toBe('/dashboard/assistant');
    const family = allByName(tree, 'Family Dashboard', 'a');
    // The header switch and the quick action.
    expect(family).toHaveLength(2);
    expect(family[1].props.href).toBe('/dashboard?view=family');

    const kid = await dashboard('child', KID);
    expect(byName(kid, 'My Chores', 'a').props.href).toBe('/dashboard/chores');
    expect(allByName(kid, 'Tasks & Chores', 'a')).toHaveLength(0);
  });

  // My Tasks marked a chore "Due today" by comparing the UTC date of due_at
  // with the UTC date of the family's midnight. Outside UTC a chore due this
  // evening was not marked and one due yesterday evening was.
  it.each([
    // 12:00 on 13 Oct in Tokyo: midnight is 2026-10-12T15:00Z.
    { zone: 'Asia/Tokyo', now: '2026-10-13T03:00:00Z', today: '2026-10-13T09:00:00Z', yesterday: '2026-10-12T09:00:00Z' },
    // 13:00 on 13 Oct in Los Angeles: this evening is already 14 Oct in UTC.
    { zone: 'America/Los_Angeles', now: '2026-10-13T20:00:00Z', today: '2026-10-14T03:00:00Z', yesterday: '2026-10-13T03:00:00Z' },
  ])('a chore due later today in the family\'s zone ($zone) is marked Due today, and one due yesterday evening is not', async ({ zone, now, today, yesterday }) => {
    vi.setSystemTime(new Date(now));
    const db = h.db as ReturnType<typeof createInMemorySupabase>;
    db.seed('chores', [
      { id: 'chore-tonight', family_id: FAMILY, title: 'Feed the cat tonight', points: 1 },
      { id: 'chore-last-night', family_id: FAMILY, title: 'Water the plants last night', points: 1 },
    ]);
    db.seed('chore_assignments', [
      { id: 'as-90', family_id: FAMILY, member_id: CAREGIVER, chore_id: 'chore-tonight', status: 'todo', due_at: today, points_awarded: null, submitted_at: null },
      { id: 'as-91', family_id: FAMILY, member_id: CAREGIVER, chore_id: 'chore-last-night', status: 'todo', due_at: yesterday, points_awarded: null, submitted_at: null },
    ]);
    const tasks = panel(await dashboard('caregiver', CAREGIVER, zone), 'My Tasks');
    const row = (title: string) => {
      const items = nodes(tasks).filter((node) => node.type === 'li' && text(node).includes(title));
      expect(items).toHaveLength(1);
      return text(items[0]);
    };
    expect(row('Feed the cat tonight')).toContain('Due today');
    expect(row('Water the plants last night')).not.toContain('Due today');
    expect(row('Water the plants last night')).toContain('To do');
  });
});
