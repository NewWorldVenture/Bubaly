// components/dashboard/family-dashboard.tsx — the "family" view of /dashboard
// (app/(app)/dashboard/page.tsx). A server component: it reads the household's
// day and renders it as cards. Every control on it is a link, so "exercising"
// one means: it is there, it is named, it sits in the card it belongs to, and
// the route it points at is a page this app has.
//
// The real FamilyDashboard, rendered over an in-memory database it reads with
// its own queries. Mocked: the server Supabase client, the request's locale,
// next/link (an <a>), the weather island (network) and the Avatar primitive.
import { existsSync } from 'node:fs';
import { cloneElement, createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { UserContext } from '@/lib/supabase/auth';
import { SOURCE_MESSAGES, translate } from '@/lib/i18n/messages';
import { createInMemorySupabase, type InMemorySupabase } from './helpers/in-memory-supabase';
import { allByName, byName, nodes, text, type Node } from './helpers/module-harness';

const mocks = vi.hoisted(() => ({ db: null as unknown }));
vi.mock('@/lib/supabase/server', () => ({ createServer: async () => mocks.db }));
vi.mock('@/lib/i18n/server', async () => {
  const { SOURCE_MESSAGES: messages, translate: tr, getMessages } = await import('@/lib/i18n/messages');
  const { DEFAULT_LOCALE, localeOrDefault } = await import('@/lib/i18n/locales');
  return {
    getTranslations: async () => (key: string, params?: Record<string, string | number>) => tr(messages, key, params),
    getLocaleContext: async () => ({ locale: localeOrDefault(DEFAULT_LOCALE), source: 'default', messages: getMessages(DEFAULT_LOCALE) }),
  };
});
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('@/components/ui/avatar', async () => ({ Avatar: (await import('./helpers/module-harness')).ui.Avatar }));
vi.mock('@/components/dashboard/dashboard-weather', () => ({ DashboardWeather: () => null }));

const { FamilyDashboard } = await import('@/components/dashboard/family-dashboard');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const FAMILY = '10000000-0000-4000-8000-000000000001';
const ME = '30000000-0000-4000-8000-000000000001';
const SAM = '20000000-0000-4000-8000-000000000001';
const MAYA = '20000000-0000-4000-8000-000000000002';
// Wednesday 9 September 2026, noon in New York. The family's week is Mon 7 – Sun 13.
const NOON_IN_NEW_YORK = '2026-09-09T16:00:00Z';

let db: InMemorySupabase;

function event(n: number, patch: Record<string, unknown>) {
  return {
    id: `40000000-0000-4000-8000-${String(n).padStart(12, '0')}`, family_id: FAMILY, title: `Event ${n}`,
    starts_at: '2026-09-09T19:30:00.000Z', ends_at: null, all_day: false, recurrence: 'none', recurrence_until: null,
    created_at: '2026-09-01T00:00:00Z', updated_at: '2026-09-01T00:00:00Z', category: 'general', description: null,
    location: null, assignee_id: null, feed_id: null, external_uid: null, onboarding_key: null, idempotency_key: null,
    created_by: null, source_recurrence: null, ...patch,
  };
}
const assignment = (id: string, patch: Record<string, unknown>) =>
  ({ id, family_id: FAMILY, chore_id: `chore-${id}`, member_id: MAYA, status: 'todo', due_at: null, ...patch });

/** A household with something behind every card. */
function busyHousehold() {
  db.seed('calendar_events', [
    event(1, { title: 'Dentist', location: 'Main St' }),
    event(2, { title: 'School photos', all_day: true, starts_at: '2026-09-09T00:00:00.000Z', ends_at: '2026-09-10T00:00:00.000Z' }),
    event(3, { title: 'Soccer', starts_at: '2026-09-12T14:00:00.000Z' }),
  ]);
  db.seed('chores', [
    { id: 'chore-bins', family_id: FAMILY, title: 'Bins' },
    { id: 'chore-lawn', family_id: FAMILY, title: 'Lawn' },
    { id: 'chore-dishes', family_id: FAMILY, title: 'Dishes' },
    { id: 'chore-laundry', family_id: FAMILY, title: 'Laundry' },
  ]);
  db.seed('chore_assignments', [
    assignment('bins', { due_at: '2026-09-09T04:00:00Z' }),
    assignment('lawn', { due_at: '2026-09-11T04:00:00Z', member_id: SAM }),
    assignment('dishes', { status: 'in_progress', due_at: '2026-09-15T04:00:00Z' }),
    assignment('laundry', { status: 'done', due_at: '2026-09-08T04:00:00Z' }),
  ]);
  db.seed('meal_plans', [{ id: 'plan-1', family_id: FAMILY, plan_date: '2026-09-08', meal_type: 'dinner', meal_id: 'meal-1' }]);
  db.seed('grocery_items', [
    { id: 'g-milk', family_id: FAMILY, list_id: 'l-open', name: 'Milk', is_checked: false, created_at: '2026-09-01T00:00:00Z' },
    { id: 'g-eggs', family_id: FAMILY, list_id: 'l-open', name: 'Eggs', is_checked: false, created_at: '2026-09-02T00:00:00Z' },
  ]);
  db.seed('family_reminders', [
    { id: 'r-1', family_id: FAMILY, title: 'Permission slip', remind_at: '2026-09-07T12:00:00Z', status: 'pending' },
    { id: 'r-2', family_id: FAMILY, title: 'Call the vet', remind_at: '2026-09-08T12:00:00Z', status: 'pending' },
  ]);
  db.seed('family_messages', ['a', 'b', 'c', 'd'].map((id) => (
    { id: `msg-${id}`, family_id: FAMILY, sender_id: 'someone-else', read_by: [], deleted_at: null, body: id })));
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOON_IN_NEW_YORK));
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  db = createInMemorySupabase();
  mocks.db = db;
  db.seed('families', [{ id: FAMILY, timezone: 'America/New_York' }]);
  db.seed('family_members', [
    { id: SAM, family_id: FAMILY, user_id: ME, role: 'parent', is_active: true, display_name: 'Sam Rivera', color: null, birthday: '1985-09-12', created_at: '2026-01-01T00:00:00Z' },
    { id: MAYA, family_id: FAMILY, user_id: null, role: 'child', is_active: true, display_name: 'Maya Rivera', color: null, birthday: '2015-03-04', created_at: '2026-01-02T00:00:00Z' },
  ]);
  db.seed('grocery_lists', [{ id: 'l-open', family_id: FAMILY, name: 'Groceries', is_archived: false, archived_at: null }]);
});
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

/** Call the plain function components (StatCard, the Link and Avatar stand-ins) so the tree is host elements. */
function resolve(node: ReactNode): ReactNode {
  if (Array.isArray(node)) return node.map(resolve);
  if (!isValidElement(node)) return node;
  const element = node as ReactElement<{ children?: ReactNode }>;
  if (typeof element.type === 'function') return resolve((element.type as (props: unknown) => ReactNode)(element.props));
  if (element.props.children === undefined) return element;
  return cloneElement(element, undefined, resolve(element.props.children));
}

async function dashboard(role = 'parent', timezone = 'America/New_York'): Promise<ReactNode> {
  const ctx = {
    user: { id: ME, email: 'sam@example.invalid' },
    memberships: [],
    active: {
      familyId: FAMILY, role,
      member: { id: SAM, role, display_name: 'Sam Rivera', user_id: ME },
      family: { id: FAMILY, name: 'Rivera', timezone },
    },
  } as unknown as UserContext;
  return resolve(await FamilyDashboard({ ctx }));
}

const children = (node: Node): Node[] => {
  const own = node.props.children as ReactNode;
  return (Array.isArray(own) ? own.flat(Infinity) : [own]).filter((child): child is Node => isValidElement(child));
};
const links = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'a');

/** The card under an <h2>: its box, its header row (the heading's own row) and its links. */
function card(tree: ReactNode, heading: string) {
  const boxes = nodes(tree).filter((node) => node.type === 'div'
    && String(node.props.className).includes('rounded-2xl')
    && nodes(node).filter((inner) => inner.type === 'h2').map(text).join('|') === heading);
  expect(boxes, `one card headed "${heading}"`).toHaveLength(1);
  const box = boxes[0];
  const header = nodes(box).filter((node) => node.type === 'div' && children(node).some((child) => child.type === 'h2'));
  expect(header).toHaveLength(1);
  return {
    box,
    /** Links beside the heading. */
    headerLinks: children(header[0]).filter((child) => child.type === 'a'),
    /** Links that are the card's own children (its footer row). */
    footerLinks: children(box).filter((child) => child.type === 'a'),
    links: links(box),
  };
}

/** A dashboard href is only a working control if the app has a page there. */
function expectRoute(href: unknown) {
  expect(typeof href).toBe('string');
  const path = String(href).split('#')[0];
  expect(path.startsWith('/')).toBe(true);
  expect(existsSync(`app/(app)${path}/page.tsx`), `no page behind ${String(href)}`).toBe(true);
}
function expectLink(link: Node, name: string, href: string) {
  expect(text(link).trim()).toBe(name);
  expect(link.props.href).toBe(href);
  expectRoute(href);
}

describe('the family dashboard', () => {
  it('CONTROL-5525E6D2B456 each stat card is one link carrying its count, its label and where it goes', async () => {
    busyHousehold();
    const tree = await dashboard();
    const expected = [
      { label: t('familyDashboard.eventsToday'), value: 2, cta: t('familyDashboard.cta.viewCalendar'), href: '/dashboard/calendar' },
      { label: t('familyDashboard.openTasks'), value: 3, cta: t('familyDashboard.cta.viewTasks'), href: '/dashboard/chores' },
      { label: t('familyDashboard.dueToday'), value: 1, cta: t('familyDashboard.cta.viewChores'), href: '/dashboard/chores' },
      { label: t('familyDashboard.birthdaysSoon'), value: 1, cta: t('familyDashboard.cta.viewAll'), href: '/dashboard/settings#members' },
      { label: t('familyDashboard.overdueAlerts'), value: 2, cta: t('familyDashboard.cta.viewReminders'), href: '/dashboard/reminders' },
      { label: t('familyDashboard.unreadMessages'), value: 4, cta: t('familyDashboard.cta.openMessages'), href: '/dashboard/messages' },
    ];
    const cards = links(tree).filter((link) => nodes(link).some((node) => node.type === 'p' && String(node.props.className).includes('text-2xl')));
    expect(cards).toHaveLength(expected.length);
    expected.forEach((want, index) => {
      const paragraphs = nodes(cards[index]).filter((node) => node.type === 'p').map((node) => text(node).trim());
      expect(paragraphs).toEqual([String(want.value), want.label, `${want.cta} →`]);
      expect(cards[index].props.href).toBe(want.href);
      expectRoute(want.href);
    });
  });

  it('CONTROL-E8A30DD6BFC1 the five tool tiles are named links to import, scan, briefing, assistant and the kitchen display', async () => {
    const tree = await dashboard();
    const expected = [
      ['magicImport', '/dashboard/inbox'], ['scanFlyer', '/dashboard/scan'], ['dailyBriefing', '/dashboard/briefing'],
      ['aiAssistant', '/dashboard/assistant'], ['kitchenDisplay', '/display'],
    ] as const;
    const tiles = links(tree).filter((link) => String(link.props.className).includes('group '));
    expect(tiles).toHaveLength(expected.length);
    expected.forEach(([key, href], index) => {
      const paragraphs = nodes(tiles[index]).filter((node) => node.type === 'p').map(text);
      expect(paragraphs).toEqual([t(`familyDashboard.tool.${key}.label`), t(`familyDashboard.tool.${key}.desc`)]);
      expect(tiles[index].props.href).toBe(href);
      expectRoute(href);
    });
  });

  it('CONTROL-CBC6F6B2B25F Today’s Schedule lists today’s events in the family’s clock, with a View Calendar link beside the heading', async () => {
    busyHousehold();
    const today = card(await dashboard(), t('familyDashboard.todaysSchedule'));
    const rows = nodes(today.box).filter((node) => node.type === 'li').map((row) => text(row));
    // The all-day event first, then 19:30Z as New York reads it; Saturday's event is not today's.
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain('School photos');
    expect(rows[1]).toContain('3:30 PM');
    expect(rows[1]).toContain('Dentist');
    expect(rows[1]).toContain('Main St');
    expect(text(today.box)).not.toContain('Soccer');

    expect(today.headerLinks).toHaveLength(1);
    expectLink(today.headerLinks[0], t('familyDashboard.viewCalendar'), '/dashboard/calendar');
  });

  it('CONTROL-ECA5E2927457 Today’s Schedule ends with a View full calendar link, also when nothing is scheduled', async () => {
    const today = card(await dashboard(), t('familyDashboard.todaysSchedule'));
    expect(text(today.box)).toContain(t('familyDashboard.nothingScheduledToday'));
    expect(today.footerLinks).toHaveLength(1);
    expectLink(today.footerLinks[0], t('familyDashboard.viewFullCalendar'), '/dashboard/calendar');
    expect(today.links).toHaveLength(2);
  });

  it('CONTROL-ECA5E2927457 Today’s Schedule ends with the same View full calendar link when events are scheduled', async () => {
    busyHousehold();
    const today = card(await dashboard(), t('familyDashboard.todaysSchedule'));
    expect(text(today.box)).not.toContain(t('familyDashboard.nothingScheduledToday'));
    expect(nodes(today.box).filter((node) => node.type === 'li')).toHaveLength(2);
    expect(today.footerLinks).toHaveLength(1);
    expectLink(today.footerLinks[0], t('familyDashboard.viewFullCalendar'), '/dashboard/calendar');
    expect(today.links).toHaveLength(2);
  });

  it('CONTROL-AA4B6D02D8DF Upcoming Events lists what comes after today with its date, with a View all link beside the heading', async () => {
    busyHousehold();
    const upcoming = card(await dashboard(), t('familyDashboard.upcomingEvents'));
    const rows = nodes(upcoming.box).filter((node) => node.type === 'li');
    expect(rows).toHaveLength(1);
    expect(nodes(rows[0]).filter((node) => node.type === 'p').map(text)).toEqual(['Sep', '12', 'Soccer', '10:00 AM']);

    expect(upcoming.headerLinks).toHaveLength(1);
    expectLink(upcoming.headerLinks[0], t('familyDashboard.viewAll'), '/dashboard/calendar');
  });

  it('CONTROL-0A13F3F51599 Upcoming Events ends with a View full calendar link, also when nothing is coming up', async () => {
    const upcoming = card(await dashboard(), t('familyDashboard.upcomingEvents'));
    expect(text(upcoming.box)).toContain(t('familyDashboard.noUpcomingEvents'));
    expect(upcoming.footerLinks).toHaveLength(1);
    expectLink(upcoming.footerLinks[0], t('familyDashboard.viewFullCalendar'), '/dashboard/calendar');
  });

  it('CONTROL-0A13F3F51599 Upcoming Events ends with the same View full calendar link when events are coming up', async () => {
    busyHousehold();
    const upcoming = card(await dashboard(), t('familyDashboard.upcomingEvents'));
    expect(text(upcoming.box)).not.toContain(t('familyDashboard.noUpcomingEvents'));
    expect(nodes(upcoming.box).filter((node) => node.type === 'li')).toHaveLength(1);
    expect(upcoming.footerLinks).toHaveLength(1);
    expectLink(upcoming.footerLinks[0], t('familyDashboard.viewFullCalendar'), '/dashboard/calendar');
    expect(upcoming.links).toHaveLength(2);
  });

  it('CONTROL-EC8392BC55F6 the assistant card says what needs attention and its Ask Anything link opens the assistant', async () => {
    busyHousehold();
    const busy = card(await dashboard(), t('familyDashboard.aiAssistant'));
    const said = text(busy.box);
    expect(said).toContain(t('familyDashboard.suggestionsIntro'));
    expect(said).toContain(t('familyDashboard.openTasksMany', { n: 3 }));
    expect(said).toContain(t('familyDashboard.upcomingEventsOne'));
    expect(said).toContain(t('familyDashboard.birthdaysOne'));
    expect(said).toContain(t('familyDashboard.overdueRemindersMany', { n: 2 }));
    expect(said).toContain(t('familyDashboard.unreadMessagesMany', { n: 4 }));
    const ask = byName(busy.box, t('familyDashboard.askAnything'), 'a');
    expect(busy.footerLinks).toEqual([ask]);
    expectLink(ask, t('familyDashboard.askAnything'), '/dashboard/assistant');
  });

  it('CONTROL-FEBD35759A01 Meals This Week has a View meal plan link beside the heading', async () => {
    const meals = card(await dashboard(), t('familyDashboard.mealsThisWeek'));
    expect(meals.headerLinks).toHaveLength(1);
    expectLink(meals.headerLinks[0], t('familyDashboard.viewMealPlan'), '/dashboard/meals');
  });

  it('CONTROL-3434A12E5075 each day of the week strip links to the meal plan, and the planned day shows its meal', async () => {
    busyHousehold();
    const meals = card(await dashboard(), t('familyDashboard.mealsThisWeek'));
    const days = nodes(meals.box).filter((node) => node.type === 'div' && children(node).some((child) => child.type === 'a')
      && children(node).some((child) => child.type === 'p') && !children(node).some((child) => child.type === 'h2'));
    expect(days.map((day) => text(children(day).filter((child) => child.type === 'p')[0]))).toEqual(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
    const dayLinks = days.map((day) => children(day).filter((child) => child.type === 'a'));
    expect(dayLinks.every((found) => found.length === 1)).toBe(true);
    expect(dayLinks.map(([link]) => link.props.href)).toEqual(Array(7).fill('/dashboard/meals'));
    expectRoute('/dashboard/meals');
    // Tuesday the 8th has dinner planned; no other day does.
    expect(dayLinks.map(([link]) => text(link))).toEqual(['', '🍽️', '', '', '', '', '']);
    expect(text(days[1])).toContain('dinner');
  });

  it('CONTROL-7A19F9E50DE1 Meals This Week ends with an Add to grocery list link', async () => {
    const meals = card(await dashboard(), t('familyDashboard.mealsThisWeek'));
    expect(meals.footerLinks).toHaveLength(1);
    expectLink(meals.footerLinks[0], t('familyDashboard.addToGroceryList'), '/dashboard/grocery');
  });

  it('CONTROL-2862A0CA48CC Chores Progress shows the share of chores done, with a View all link beside the heading', async () => {
    busyHousehold();
    const chores = card(await dashboard(), t('familyDashboard.choresProgress'));
    // One of four assignments is done.
    expect(nodes(chores.box).filter((node) => node.type === 'span').map(text)).toEqual(['25%', t('familyDashboard.completed')]);
    expect(chores.headerLinks).toHaveLength(1);
    expectLink(chores.headerLinks[0], t('familyDashboard.viewAll'), '/dashboard/chores');
  });

  it('CONTROL-D636F1FFDFF1 Chores Progress ends with a View chores link', async () => {
    const chores = card(await dashboard(), t('familyDashboard.choresProgress'));
    expect(chores.footerLinks).toHaveLength(1);
    expectLink(chores.footerLinks[0], t('familyDashboard.viewChores'), '/dashboard/chores');
    expect(chores.links).toHaveLength(2);
  });

  it('CONTROL-632618BAE908 an empty grocery list offers an Add items link, and a list with items lists them instead', async () => {
    const empty = card(await dashboard(), t('familyDashboard.groceryList'));
    expect(text(empty.box)).toContain(t('familyDashboard.groceryListIsEmpty'));
    const add = allByName(empty.box, t('familyDashboard.addItems'), 'a');
    expect(add).toHaveLength(1);
    expectLink(add[0], t('familyDashboard.addItems'), '/dashboard/grocery');
    expect(empty.links).toHaveLength(2);

    busyHousehold();
    const stocked = card(await dashboard(), t('familyDashboard.groceryList'));
    expect(nodes(stocked.box).filter((node) => node.type === 'li').map(text)).toEqual(['Milk', 'Eggs']);
    expect(text(stocked.box)).not.toContain(t('familyDashboard.groceryListIsEmpty'));
    expect(allByName(stocked.box, t('familyDashboard.addItems'), 'a')).toHaveLength(0);
    expect(stocked.links).toHaveLength(1);
  });

  it('CONTROL-BA1035CCD962 the Grocery List card ends with a View full list link', async () => {
    busyHousehold();
    const grocery = card(await dashboard(), t('familyDashboard.groceryList'));
    expect(grocery.footerLinks).toHaveLength(1);
    expectLink(grocery.footerLinks[0], t('familyDashboard.viewFullList'), '/dashboard/grocery');
  });

  it('CONTROL-EEFF04235D35 Tasks Due names each open chore and who has it, with a View all link beside the heading', async () => {
    busyHousehold();
    const tasks = card(await dashboard(), t('familyDashboard.tasksDue'));
    const rows = nodes(tasks.box).filter((node) => node.type === 'li').map((row) => text(row));
    // Open chores only, soonest first; the finished Laundry is not due.
    expect(rows).toHaveLength(3);
    expect(rows[0]).toBe(`Bins${t('familyDashboard.dueToday')}Maya`);
    expect(rows[1]).toBe(`Lawn${t('familyDashboard.dueInDays', { n: 2 })}Sam`);
    expect(rows[2]).toBe(`Dishes${t('familyDashboard.dueInDays', { n: 6 })}Maya`);
    expect(text(tasks.box)).not.toContain('Laundry');

    expect(tasks.headerLinks).toHaveLength(1);
    expectLink(tasks.headerLinks[0], t('familyDashboard.viewAll'), '/dashboard/chores');
  });

  it('CONTROL-C6C7FFD80024 Tasks Due ends with a View all tasks link, also when the family is caught up', async () => {
    const tasks = card(await dashboard(), t('familyDashboard.tasksDue'));
    expect(text(tasks.box)).toContain(t('familyDashboard.allCaughtUp'));
    expect(tasks.footerLinks).toHaveLength(1);
    expectLink(tasks.footerLinks[0], t('familyDashboard.viewAllTasks'), '/dashboard/chores');
  });

  it('CONTROL-C6C7FFD80024 Tasks Due ends with the same View all tasks link when chores are open', async () => {
    busyHousehold();
    const tasks = card(await dashboard(), t('familyDashboard.tasksDue'));
    expect(text(tasks.box)).not.toContain(t('familyDashboard.allCaughtUp'));
    expect(nodes(tasks.box).filter((node) => node.type === 'li')).toHaveLength(3);
    expect(tasks.footerLinks).toHaveLength(1);
    expectLink(tasks.footerLinks[0], t('familyDashboard.viewAllTasks'), '/dashboard/chores');
    expect(tasks.links).toHaveLength(2);
  });

  it('CONTROL-30E2EC6060AF the Recent Activity card has a View all link to the activity feed beside the heading', async () => {
    // It was pinned to the calendar; the family's activity has its own page.
    const activity = card(await dashboard(), t('familyDashboard.recentActivity'));
    expect(activity.headerLinks).toHaveLength(1);
    expectLink(activity.headerLinks[0], t('familyDashboard.viewAll'), '/dashboard/activity');
    expect(activity.links).toHaveLength(1);
  });

  // Only a parent can invite, edit or remove on the members settings (settings-module's isAdmin);
  // an adult was shown these links and landed with nothing to do there.
  it.each(['parent'])('CONTROL-27BD105231FD a %s sees a Manage link to the members settings beside the Family Members heading', async (role) => {
    const family = card(await dashboard(role), t('familyDashboard.familyMembers'));
    expect(nodes(family.box).filter((node) => node.type === 'li')).toHaveLength(2);
    expect(text(family.box)).toContain('Sam Rivera');
    expect(text(family.box)).toContain('Maya Rivera');
    expect(family.headerLinks).toHaveLength(1);
    expectLink(family.headerLinks[0], t('familyDashboard.manage'), '/dashboard/settings#members');
  });

  it.each(['parent'])('CONTROL-8FFB97A8934A a %s sees an Invite a family member link under the member list', async (role) => {
    const family = card(await dashboard(role), t('familyDashboard.familyMembers'));
    expect(family.footerLinks).toHaveLength(1);
    expectLink(family.footerLinks[0], t('familyDashboard.inviteAFamilyMember'), '/dashboard/settings#members');
    expect(family.links).toHaveLength(2);
  });

  it.each(['adult', 'teen', 'child', 'caregiver', 'guest'])('CONTROL-27BD105231FD CONTROL-8FFB97A8934A a %s sees the members but neither Manage nor Invite', async (role) => {
    const family = card(await dashboard(role), t('familyDashboard.familyMembers'));
    expect(nodes(family.box).filter((node) => node.type === 'li')).toHaveLength(2);
    expect(family.links).toHaveLength(0);
    expect(text(family.box)).not.toContain(t('familyDashboard.manage'));
    expect(text(family.box)).not.toContain(t('familyDashboard.inviteAFamilyMember'));
  });

  // ── what the cards say ─────────────────────────────────────────────────────
  // Each of these failed against the dashboard as it was.

  it('Chores Progress counts an approved chore as completed, and its three figures add up to every chore', async () => {
    // A chore that needs approval finishes as 'approved'; one that does not, as 'done' (lib/services/tasks).
    db.seed('chore_assignments', [
      assignment('a', { status: 'todo' }), assignment('b', { status: 'in_progress' }), assignment('c', { status: 'submitted' }),
      assignment('d', { status: 'approved' }), assignment('e', { status: 'approved' }), assignment('f', { status: 'done' }),
    ]);
    const chores = card(await dashboard(), t('familyDashboard.choresProgress'));
    expect(nodes(chores.box).filter((node) => node.type === 'span').map(text)).toEqual(['50%', t('familyDashboard.completed')]);
    const figures = nodes(chores.box).filter((node) => node.type === 'div' && children(node).length === 2
      && children(node).every((child) => child.type === 'p')).map((pair) => children(pair).map(text));
    expect(figures).toEqual([
      ['3', t('familyDashboard.completed')],
      // Started or handed in, and not finished: never the finished ones.
      ['2', t('familyDashboard.progress.inProgress')],
      ['1', t('familyDashboard.progress.remaining')],
    ]);
  });

  it('Tasks Due calls a chore due late this evening due today, and a chore from Monday overdue rather than due in minus two days', async () => {
    db.seed('chores', [{ id: 'chore-late', family_id: FAMILY, title: 'Bins' }, { id: 'chore-tonight', family_id: FAMILY, title: 'Homework' }, { id: 'chore-tomorrow', family_id: FAMILY, title: 'Lawn' }]);
    db.seed('chore_assignments', [
      assignment('late', { due_at: '2026-09-07T04:00:00Z' }),
      // 10 PM on Wednesday in New York, which is already Thursday in UTC.
      assignment('tonight', { due_at: '2026-09-10T02:00:00Z' }),
      // 10 PM on Thursday: tomorrow, not "in 2 days".
      assignment('tomorrow', { due_at: '2026-09-11T02:00:00Z' }),
    ]);
    const tasks = card(await dashboard(), t('familyDashboard.tasksDue'));
    expect(nodes(tasks.box).filter((node) => node.type === 'li').map((row) => text(row))).toEqual([
      `Bins${t('todos.overdue')}Maya`,
      `Homework${t('familyDashboard.dueToday')}Maya`,
      `Lawn${t('familyDashboard.dueInOneDay')}Maya`,
    ]);
    expect(text(tasks.box)).not.toContain('-');
  });

  const birthdaysSoon = (tree: ReactNode) => {
    const tile = links(tree).filter((link) => text(link).includes(t('familyDashboard.birthdaysSoon')));
    expect(tile).toHaveLength(1);
    return text(nodes(tile[0]).filter((node) => node.type === 'p')[0]);
  };

  it('Birthdays Soon counts a birthday in the first days of January when it is the last week of December', async () => {
    vi.setSystemTime(new Date('2026-12-29T17:00:00Z'));
    db.seed('family_members', [
      { id: 'm-jan', family_id: FAMILY, user_id: null, role: 'child', is_active: true, display_name: 'Jan', color: null, birthday: '2012-01-02', created_at: '2026-01-03T00:00:00Z' },
    ]);
    const tree = await dashboard();
    // Jan's on 2 January; Sam's (12 September) and Maya's (4 March) are not this week.
    expect(birthdaysSoon(tree)).toBe('1');
    expect(text(card(tree, t('familyDashboard.aiAssistant')).box)).toContain(t('familyDashboard.birthdaysOne'));
  });

  it('Birthdays Soon is the family’s week in Tokyo: the birthday seven days out counts and yesterday’s is over', async () => {
    // 16:00Z is 01:00 on Thursday 10 September in Tokyo, and noon on Wednesday the 9th in New York.
    // Sam's birthday (12 September) is in the week either way.
    const teen = (id: string, birthday: string) =>
      ({ id, family_id: FAMILY, user_id: null, role: 'teen', is_active: true, display_name: id, color: null, birthday, created_at: '2026-01-03T00:00:00Z' });
    db.seed('family_members', [teen('Ren', '2011-09-17')]);
    // Seven days out from the 10th; eight from the 9th.
    expect(birthdaysSoon(await dashboard('parent', 'Asia/Tokyo'))).toBe('2');
    expect(birthdaysSoon(await dashboard('parent', 'America/New_York'))).toBe('1');

    db.seed('family_members', [teen('Yuki', '2010-09-09')]);
    // Yesterday in Tokyo; today in New York.
    expect(birthdaysSoon(await dashboard('parent', 'Asia/Tokyo'))).toBe('2');
    expect(birthdaysSoon(await dashboard('parent', 'America/New_York'))).toBe('2');
  });

  const weekStrip = (tree: ReactNode) => {
    const meals = card(tree, t('familyDashboard.mealsThisWeek'));
    return meals.links.filter((link) => link.props.href === '/dashboard/meals' && !meals.headerLinks.includes(link));
  };

  it('CONTROL-3434A12E5075 each day link in the week strip is named for its day, so it is not seven unnamed links', async () => {
    busyHousehold();
    const strip = weekStrip(await dashboard());
    expect(strip.map((link) => link.props['aria-label'])).toEqual([
      'Monday, Sep 7', 'Tuesday, Sep 8', 'Wednesday, Sep 9', 'Thursday, Sep 10', 'Friday, Sep 11', 'Saturday, Sep 12', 'Sunday, Sep 13',
    ].map((day) => t('familyDashboard.mealsOnDay', { day })));
    expect(t('familyDashboard.mealsOnDay', { day: 'Monday, Sep 7' })).toBe('Meals on Monday, Sep 7');
  });

  it('the week strip is the family’s Monday-to-Sunday in Tokyo: this Sunday’s dinner shows and last Sunday’s does not', async () => {
    // Thursday 10 September in Tokyo: the week is Mon 7 – Sun 13.
    db.seed('meal_plans', [
      { id: 'plan-last-sunday', family_id: FAMILY, plan_date: '2026-09-06', meal_type: 'breakfast', meal_id: 'meal-1' },
      { id: 'plan-this-sunday', family_id: FAMILY, plan_date: '2026-09-13', meal_type: 'dinner', meal_id: 'meal-2' },
    ]);
    const strip = weekStrip(await dashboard('parent', 'Asia/Tokyo'));
    expect(strip.map((link) => text(link))).toEqual(['', '', '', '', '', '', '🍽️']);
    expect(strip[6].props['aria-label']).toBe(t('familyDashboard.mealsOnDay', { day: 'Sunday, Sep 13' }));
  });

  it('each suggestion in the assistant card is a link to the page its "→" names, not text that only looks like one', async () => {
    busyHousehold();
    const assistant = card(await dashboard(), t('familyDashboard.aiAssistant'));
    const suggestions = assistant.links.filter((link) => !assistant.footerLinks.includes(link));
    expect(suggestions.map((link) => [text(link), link.props.href])).toEqual([
      [`${t('familyDashboard.openTasksMany', { n: 3 })}${t('familyDashboard.viewTasks')} →`, '/dashboard/chores'],
      [`${t('familyDashboard.upcomingEventsOne')}${t('familyDashboard.viewCalendar')} →`, '/dashboard/calendar'],
      [`${t('familyDashboard.birthdaysOne')}${t('familyDashboard.viewMembers')} →`, '/dashboard/settings#members'],
      [`${t('familyDashboard.overdueRemindersMany', { n: 2 })}${t('familyDashboard.checkReminders')} →`, '/dashboard/reminders'],
      [`${t('familyDashboard.unreadMessagesMany', { n: 4 })}${t('familyDashboard.openMessages')} →`, '/dashboard/messages'],
    ]);
    suggestions.forEach((link) => expectRoute(link.props.href));
  });

  it('the grocery suggestion links to the grocery list', async () => {
    db.seed('meal_plans', [{ id: 'plan-1', family_id: FAMILY, plan_date: '2026-09-08', meal_type: 'dinner', meal_id: 'meal-1' }]);
    const assistant = card(await dashboard(), t('familyDashboard.aiAssistant'));
    const suggestions = assistant.links.filter((link) => !assistant.footerLinks.includes(link));
    // Beside Sam's birthday on Saturday, which is the household's other suggestion.
    expect(suggestions.map((link) => [text(link), link.props.href])).toEqual([
      [`${t('familyDashboard.mealsNoGroceries')}${t('familyDashboard.buildList')} →`, '/dashboard/grocery'],
      [`${t('familyDashboard.birthdaysOne')}${t('familyDashboard.viewMembers')} →`, '/dashboard/settings#members'],
    ]);
  });
});
