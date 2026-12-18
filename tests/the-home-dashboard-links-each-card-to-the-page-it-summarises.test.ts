// components/dashboard/ai-home-dashboard.tsx — the AI home dashboard (the
// Home page at /dashboard). It is a server component: every control it renders
// itself is a link, so "using" a control is following it. Each `it` below
// renders the REAL dashboard over an in-memory database, finds the link the way
// a reader would (by its accessible name), and asserts where it goes, that the
// route it goes to exists, and the state that decides whether it is shown.
//
// Rendered with tests/helpers/module-harness.tsx: the async server tree is
// awaited, then expanded with the harness so the client islands it keeps real
// (NeedsAttention, HomeOutcomeCard) render to host elements too.
import { existsSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { UserContext } from '@/lib/supabase/auth';
import { SOURCE_MESSAGES, translate } from '@/lib/i18n/messages';
import { createInMemorySupabase, withFaults, type InMemorySupabase } from './helpers/in-memory-supabase';
import { allByName, byName, expand, nodes, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const mocks = vi.hoisted(() => ({ db: null as unknown }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/supabase/server', () => ({ createServer: async () => mocks.db, createServiceClient: () => mocks.db }));
vi.mock('@/lib/supabase/auth', () => ({ isSuperAdmin: async () => false }));
vi.mock('@/lib/i18n/server', async () => {
  const { getMessages } = await import('@/lib/i18n/messages');
  const { DEFAULT_LOCALE, localeOrDefault } = await import('@/lib/i18n/locales');
  return { getLocaleContext: async () => ({ locale: localeOrDefault(DEFAULT_LOCALE), source: 'default', messages: getMessages(DEFAULT_LOCALE) }) };
});
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('@/components/ui/avatar', async () => ({ Avatar: (await import('./helpers/module-harness')).ui.Avatar }));
// Module boundaries the page reaches beyond its own reads: plan billing, the
// AI approvals service and the completed-work ledger.
vi.mock('@/lib/server/plan', () => ({ resolveFamilyPlanLevel: async () => 1 }));
vi.mock('@/lib/services/approvals', () => ({ listPending: async () => ({ ok: true, data: [] }) }));
vi.mock('@/lib/home/completed', () => ({ loadCompletedByBubaly: async () => ({ ok: true, data: [] }) }));
// Client islands with their own controls, audited on their own.
vi.mock('@/components/concierge/ask-bubaly', () => ({ AskBubaly: () => null }));
vi.mock('@/components/concierge/working-on', () => ({ WorkingOn: () => null }));
vi.mock('@/components/concierge/completed-by-bubaly', () => ({ CompletedByBubaly: () => null }));
vi.mock('@/components/dashboard/quick-actions', () => ({ DashboardQuickActions: () => null }));
vi.mock('@/components/dashboard/insight-hero', () => ({ InsightHero: () => null }));
vi.mock('@/components/approvals/approval-card', () => ({ ApprovalCard: () => null }));
vi.mock('@/components/dashboard/home-approval-actions', () => ({ HomeApprovalActions: () => null }));
vi.mock('@/components/family/record-actions', () => ({ RecommendationActions: () => null }));
vi.mock('@/components/concierge/needs-you-actions', () => ({ FactSuggestionActions: () => null, InboxMessageActions: () => null }));

const { AiHomeDashboard } = await import('@/components/dashboard/ai-home-dashboard');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const FAMILY = 'fam';
const ZONE = 'America/New_York';
// Noon in New York on Wednesday 9 September 2026.
const NOW = new Date('2026-09-09T16:00:00Z');

function context(role = 'parent'): UserContext {
  return {
    user: { id: 'user-sam', email: 'sam@example.invalid' },
    memberships: [],
    active: {
      familyId: FAMILY, role,
      member: { id: 'm-sam', role, display_name: 'Sam Rivera', user_id: 'user-sam' },
      family: { id: FAMILY, name: 'Riveras', timezone: ZONE },
    },
  } as unknown as UserContext;
}

let db: InMemorySupabase;
async function home(role = 'parent') {
  resetHookSlots(h.hooks);
  h.timeZone = ZONE;
  const tree = await AiHomeDashboard({ ctx: context(role) });
  return expand(tree, h.hooks);
}
const links = (tree: unknown) => nodes(tree as Node).filter((node) => node.type === 'a');
const routeExists = (href: string) => existsSync(`app/(app)${href}/page.tsx`);

function event(id: string, title: string, starts_at: string, ends_at: string) {
  return { id, family_id: FAMILY, title, starts_at, ends_at, all_day: false, assignee_id: null, recurrence: 'none', recurrence_until: null, location: null };
}
function reminder(id: string, title: string, remind_at: string) {
  return { id, family_id: FAMILY, title, remind_at, status: 'active', member_id: null, priority: 'medium', idempotency_key: null, tags: null };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  db = createInMemorySupabase();
  mocks.db = db;
  db.seed('families', [{ id: FAMILY, timezone: ZONE }]);
  db.seed('family_members', [
    { id: 'm-sam', family_id: FAMILY, display_name: 'Sam Rivera', role: 'parent', is_active: true, user_id: 'user-sam', created_at: '2024-01-01T00:00:00Z' },
    { id: 'm-ana', family_id: FAMILY, display_name: 'Ana Rivera', role: 'child', is_active: true, user_id: null, created_at: '2024-01-02T00:00:00Z' },
  ]);
});
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

describe('the home dashboard header and AI nudge', () => {
  it('the Ask AI pill in the greeting header opens the assistant', async () => {
    const tree = await home();
    // The greeting greets the reader by first name only.
    expect(text(tree)).toContain(', Sam.');
    const ask = byName(tree, t('aiHomeDashboard.askAi'), 'a');
    expect(ask.props.href).toBe('/dashboard/assistant');
    expect(routeExists('/dashboard/assistant')).toBe(true);
    expect(allByName(tree, t('aiHomeDashboard.askAi'), 'a')).toHaveLength(1);
  });

  it('the Ask your AI Chief of Staff card at the foot of the page opens the assistant', async () => {
    const tree = await home();
    const nudge = byName(tree, new RegExp(`^${t('aiHomeDashboard.askYourAiChiefOfStaff')}`), 'a');
    expect(nudge.props.href).toBe('/dashboard/assistant');
    expect(text(nudge)).toContain(t('aiHomeDashboard.planMealsResolveScheduleConflictsDraft'));
    // It is the last link on the page, a different element from the header pill.
    expect(links(tree).at(-1)).toBe(nudge);
    expect(nudge).not.toBe(byName(tree, t('aiHomeDashboard.askAi'), 'a'));
  });
});

describe('the proactive cards', () => {
  it('the relationship reminder opens the relationship page when a date is inside its reminder window, and is absent otherwise', async () => {
    const before = await home();
    expect(allByName(before, /tap for gift ideas/, 'a')).toHaveLength(0);

    // 12 September is three days off in New York; ten years since 2016.
    db.seed('relationship_dates', [{
      id: 'rel-1', family_id: FAMILY, kind: 'anniversary', title: 'Wedding anniversary', event_date: '2016-09-12',
      recurs_annually: true, reminder_days_before: 7, status: 'upcoming',
    }]);
    const tree = await home();
    const card = byName(tree, /^Wedding anniversary in 3 days/, 'a');
    expect(card.props.href).toBe('/dashboard/relationship');
    expect(routeExists('/dashboard/relationship')).toBe(true);
    expect(text(card)).toContain('10th anniversary');
    expect(text(card)).toContain(t('aiHomeDashboard.tapForGiftIdeas'));
  });

  it('the Family Autopilot summary opens the autopilot page and counts what Bubaly handled', async () => {
    const before = await home();
    expect(allByName(before, new RegExp(t('aiHomeDashboard.familyAutopilot')), 'a')).toHaveLength(0);

    db.seed('autopilot_suggestions', [
      { id: 'sug-1', family_id: FAMILY, status: 'executed', title: 'Booked the dentist', kind: 'meal', urgency: 1, confidence: 90 },
      { id: 'sug-2', family_id: FAMILY, status: 'approved', title: 'Reordered milk', kind: 'meal', urgency: 1, confidence: 90 },
    ]);
    const tree = await home();
    const card = byName(tree, new RegExp(`^${t('aiHomeDashboard.familyAutopilot')}`), 'a');
    expect(card.props.href).toBe('/dashboard/autopilot');
    expect(routeExists('/dashboard/autopilot')).toBe(true);
    expect(text(card)).toContain('2handled');
  });
});

describe('the Front Desk, Inbox and Concierge tiles', () => {
  it('the Front Desk tile opens the front desk with the unread call count, and a guest is not offered it', async () => {
    db.seed('call_logs', [
      { id: 'call-1', family_id: FAMILY, is_read: false },
      { id: 'call-2', family_id: FAMILY, is_read: false },
      { id: 'call-3', family_id: FAMILY, is_read: true },
    ]);
    const tree = await home();
    const tile = byName(tree, new RegExp(`^${t('aiHomeDashboard.frontDesk')}`), 'a');
    expect(tile.props.href).toBe('/dashboard/front-desk');
    expect(routeExists('/dashboard/front-desk')).toBe(true);
    expect(text(tile)).toContain('2 new calls');

    const guest = await home('guest');
    expect(links(guest).some((link) => link.props.href === '/dashboard/front-desk')).toBe(false);
  });

  it('the Inbox tile opens the inbox with the unread message count, and a guest is not offered it', async () => {
    db.seed('family_communications', [
      { id: 'msg-1', family_id: FAMILY, status: 'unread' },
      { id: 'msg-2', family_id: FAMILY, status: 'read' },
    ]);
    const tree = await home();
    const tile = byName(tree, new RegExp(`^${t('aiHomeDashboard.inbox')}`), 'a');
    expect(tile.props.href).toBe('/dashboard/inbox');
    expect(routeExists('/dashboard/inbox')).toBe(true);
    expect(text(tile)).toContain('1 unread');

    const guest = await home('guest');
    expect(links(guest).some((link) => link.props.href === '/dashboard/inbox')).toBe(false);
  });

  it('the Concierge tile opens the concierge and names the newest active plan', async () => {
    db.seed('concierge_plans', [
      { id: 'plan-old', family_id: FAMILY, title: 'Ski week', kind: 'trip', status: 'booked', created_at: '2026-08-01T00:00:00Z' },
      { id: 'plan-new', family_id: FAMILY, title: 'Lisbon in October', kind: 'trip', status: 'planning', created_at: '2026-09-01T00:00:00Z' },
    ]);
    const tree = await home();
    const tile = byName(tree, new RegExp(`^${t('aiHomeDashboard.concierge')}`), 'a');
    expect(tile.props.href).toBe('/dashboard/concierge');
    expect(routeExists('/dashboard/concierge')).toBe(true);
    expect(text(tile)).toContain('Lisbon in October');
    expect(text(tile)).not.toContain('Ski week');
    // A guest still has the concierge.
    const guest = await home('guest');
    expect(byName(guest, new RegExp(`^${t('aiHomeDashboard.concierge')}`), 'a').props.href).toBe('/dashboard/concierge');
  });
});

describe('Today', () => {
  it('the Today section View all link opens the calendar', async () => {
    const tree = await home();
    const viewAll = byName(tree, t('aiHomeDashboard.viewAll'), 'a');
    expect(viewAll.props.href).toBe('/dashboard/calendar');
    expect(routeExists('/dashboard/calendar')).toBe(true);
  });

  it("each item on today's schedule opens the page that owns it: an event the calendar, a reminder the reminders", async () => {
    db.seed('calendar_events', [event('ev-today', 'Swim practice', '2026-09-09T21:00:00.000Z', '2026-09-09T22:00:00.000Z')]);
    db.seed('family_reminders', [reminder('rem-today', 'Call grandma', '2026-09-09T22:30:00.000Z')]);
    const tree = await home();
    const schedule = nodes(tree).find((node) => node.type === 'ul' && node.props['aria-label'] === t('aiHomeDashboard.todaysSchedule'));
    expect(schedule).toBeDefined();
    const items = links(schedule);
    expect(items.map((link) => [text(link).startsWith('Swim practice') ? 'Swim practice' : text(link).startsWith('Call grandma') ? 'Call grandma' : text(link), link.props.href]))
      .toEqual([['Swim practice', '/dashboard/calendar'], ['Call grandma', '/dashboard/reminders']]);
    expect(routeExists('/dashboard/reminders')).toBe(true);
    // The event's time is the family's: 5:00 PM in New York.
    expect(text(items[0])).toMatch(/5:00\s?PM/);
    // So is the reminder's: 6:30 PM in New York, whatever zone the server runs in.
    expect(text(items[1])).toMatch(/^Call grandma6:30\s?PM$/);
  });

  it('each task owed by today opens the page it lives on and says why it is listed', async () => {
    db.seed('todo_items', [{ id: 'todo-1', family_id: FAMILY, title: 'Return library books', due_date: '2026-09-07', is_done: false, priority: 'high', assigned_to_id: null }]);
    db.seed('chores', [{ id: 'chore-def', family_id: FAMILY, title: 'Feed the cat' }]);
    db.seed('chore_assignments', [{ id: 'ca-1', family_id: FAMILY, chore_id: 'chore-def', member_id: 'm-ana', status: 'todo', due_at: '2026-09-09T20:00:00.000Z' }]);
    const tree = await home();
    const tasks = nodes(tree).find((node) => node.type === 'ul' && node.props['aria-label'] === t('aiHomeDashboard.dueToday'));
    expect(tasks).toBeDefined();
    const byTitle = Object.fromEntries(links(tasks).map((link) => [text(link).includes('Return library books') ? 'todo' : 'chore', link]));
    expect(byTitle.todo.props.href).toBe('/dashboard/todos');
    expect(byTitle.chore.props.href).toBe('/dashboard/chores');
    expect(text(byTitle.chore)).toContain('Feed the cat');
    expect(routeExists('/dashboard/todos')).toBe(true);
    expect(routeExists('/dashboard/chores')).toBe(true);
    // The overdue todo ranks ahead of the chore due later today.
    expect(links(tasks)[0]).toBe(byTitle.todo);
  });
});

describe('Coming up', () => {
  it('the Coming Up Calendar link opens the calendar, and the section is absent with nothing coming up', async () => {
    const empty = await home();
    expect(allByName(empty, t('aiHomeDashboard.calendar'), 'a')).toHaveLength(0);

    db.seed('calendar_events', [event('ev-fri', 'School play', '2026-09-11T23:00:00.000Z', '2026-09-12T00:30:00.000Z')]);
    const tree = await home();
    const calendar = byName(tree, t('aiHomeDashboard.calendar'), 'a');
    expect(calendar.props.href).toBe('/dashboard/calendar');
  });

  it('each coming-up item opens its own page: an event the calendar, a reminder the reminders', async () => {
    db.seed('calendar_events', [event('ev-fri', 'School play', '2026-09-11T23:00:00.000Z', '2026-09-12T00:30:00.000Z')]);
    db.seed('family_reminders', [reminder('rem-thu', 'Renew parking permit', '2026-09-11T01:15:00.000Z')]);
    const tree = await home();
    const play = byName(tree, /^School play/, 'a');
    const permit = byName(tree, /^Renew parking permit/, 'a');
    expect(play.props.href).toBe('/dashboard/calendar');
    expect(permit.props.href).toBe('/dashboard/reminders');
    // In time order: the reminder (Thursday evening) before the play (Friday).
    const order = links(tree);
    const permitAt = order.findIndex((link) => link === permit);
    const playAt = order.findIndex((link) => link === play);
    expect(permitAt).toBeGreaterThanOrEqual(0);
    expect(permitAt).toBeLessThan(playAt);
    // The event's date and time are the family's: Fri, Sep 11, 7:00 PM in New York.
    expect(text(play)).toMatch(/Sep 11, 7:00\s?PM/);
    // So are the reminder's: Thursday Sep 10, 9:15 PM in New York, whatever zone the server runs in.
    expect(text(permit)).toMatch(/^Renew parking permitSep 10, 9:15\s?PM$/);
  });
});

describe('a calendar that could not be read', () => {
  it('the Try again link in each calendar notice reloads the Home page', async () => {
    mocks.db = withFaults(db, (table) => (table === 'calendar_events' ? { message: 'synthetic calendar read failure' } : null));
    const tree = await home();
    const notices = nodes(tree).filter((node) => node.props.role === 'status');
    const said = notices.map((notice) => text(notice));
    expect(said.some((line) => line.startsWith(t('homeCalendar.todayUnavailable')))).toBe(true);
    expect(said.some((line) => line.startsWith(t('homeCalendar.upcomingUnavailable')))).toBe(true);
    expect(said.some((line) => line.startsWith(t('homeCalendar.conflictsUnavailable')))).toBe(true);
    const retries = allByName(tree, t('root.tryAgain'), 'a');
    expect(retries).toHaveLength(3);
    // Each notice carries its own link.
    expect(notices.map((notice) => byName(notice, t('root.tryAgain'), 'a'))).toEqual(retries);
    expect(retries.map((retry) => retry.props.href)).toEqual(['/dashboard', '/dashboard', '/dashboard']);
    expect(routeExists('/dashboard')).toBe(true);
    // No "clear day" claim from a calendar nobody read.
    expect(text(tree)).not.toContain(t('aiHomeDashboard.aClearDayNothingScheduledAnd'));
  });

  it('control: with the calendar read, no notice and no Try again link is shown', async () => {
    const tree = await home();
    expect(allByName(tree, t('root.tryAgain'), 'a')).toHaveLength(0);
  });
});
