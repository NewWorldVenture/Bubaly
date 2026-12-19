// components/modules/sports-module.tsx — the Sports hub. A family keeps its
// teams (teams), the games and practices ahead (sports_events) and the results
// behind (game_results, which the standings are counted from). Every control on
// the page, in its sidebar and in its three dialogs is driven here the way a
// user would: click, type, pick, save; and the outcome is read back from the
// database, the screen and the toasts.
//
// The REAL SportsModule and the REAL AiInsight it opens, rendered with
// tests/helpers/module-harness.tsx against an InMemorySupabase. Only module
// boundaries are replaced: the realtime hook, the Supabase client, app context,
// toast, confirm, the locale provider, `fetch`, and the UI primitives (plain
// host elements).
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { INSIGHT_META } from '@/lib/ai/insights';
import { describeDbError } from '@/lib/supabase/errors';
import { createInMemorySupabase, withFaults, type FaultCall } from './helpers/in-memory-supabase';
import { FAMILY } from './helpers/household-fixtures';
import { allByName, byName, change, click, has, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const asked = vi.hoisted(() => [] as { title?: string; confirmLabel?: string }[]);

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).realtimeQueryModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
// The confirm dialog, answering what the test says and keeping what it was asked.
vi.mock('@/components/ui/confirm', () => ({
  useConfirm: () => async (options: { title?: string; confirmLabel?: string }) => { asked.push(options); return h.confirmAnswer; },
}));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/avatar', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/states', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);

const { SportsModule } = await import('@/components/modules/sports-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const fail = { code: 'XX000', message: 'database unavailable' };

let db: ReturnType<typeof createInMemorySupabase>;
let faultOn: ((table: string, calls: FaultCall[]) => typeof fail | null) | null;
let fetched: ReturnType<typeof vi.fn>;

const ADA = { id: 'member-1', display_name: 'Ada Lovelace', role: 'parent', is_active: true, color: null, birthday: null };
const BEN = { id: 'member-2', display_name: 'Ben Lovelace', role: 'child', is_active: true, color: null, birthday: null };
const THUNDER = { id: 'team-1', team_name: 'Thunder FC', sport: 'Soccer', season: 'Fall 2026', coach: 'Smith', member_id: 'member-2', created_at: '2026-09-02T00:00:00Z' };
const HAWKS = { id: 'team-2', team_name: 'Hawks', sport: 'Basketball', created_at: '2026-09-01T00:00:00Z' };
const PRACTICE = { id: 'event-1', title: 'Evening practice', event_type: 'practice', sport: 'Soccer', team: 'Thunder FC', starts_at: '2026-10-12T01:00:00+00:00', location: 'Field 3', member_id: 'member-2' };
const HOME_GAME = { id: 'event-2', title: 'Home game', event_type: 'game', sport: 'Basketball', starts_at: '2026-10-15T20:00:00+00:00' };

const owned = { family_id: FAMILY, created_by: 'user-1' };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-10T15:00:00Z'));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase({ defaults: {
    sports_events: { ...owned, event_type: 'game', sport: null, team: null, location: null, member_id: null },
    teams: { ...owned, season: null, coach: null, member_id: null, is_active: true },
    game_results: { ...owned, team_id: null, our_score: 0, their_score: 0, result: 'win', notes: null },
  } });
  faultOn = null;
  h.db = withFaults(db, (table, calls) => faultOn?.(table, calls) ?? null);
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.confirmAnswer = true;
  // The family lives in Los Angeles whatever zone the device (TZ) is in.
  h.timeZone = 'America/Los_Angeles';
  h.app.members = [ADA, BEN];
  h.app.selfMember = ADA;
  asked.length = 0;
  fetched = vi.fn(async () => ({ ok: true, json: async () => ({ text: 'Stretch before Saturday.' }) }));
  vi.stubGlobal('fetch', fetched);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const screen = () => render(h.hooks, createElement(SportsModule));
const dialogTitles = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog').map((node) => node.props['aria-label']);
function dialog(tree: ReactNode, title: string): Node {
  const found = nodes(tree).find((node) => node.props.role === 'dialog' && node.props['aria-label'] === title);
  if (!found) throw new Error(`no dialog titled ${title}`);
  return found;
}
const headings = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'h2').map((node) => text(node));
const withClass = (found: Node[], className: string) => found.filter((node) => String(node.props.className).split(' ').includes(className));
const activeTab = (tree: ReactNode) => withClass(nodes(tree), 'tab-item-active').map((node) => text(node));
const tab = (tree: ReactNode, key: string) => withClass(allByName(tree, t(key), 'button'), 'tab-item')[0];
const eventRows = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'tr' && nodes(node).some((cell) => cell.type === 'td'))
  .map((row) => nodes(row.props.children as ReactNode).filter((cell) => cell.type === 'td').map((cell) => text(cell)));
/** The card under a heading: its text, to read what the screen says there. */
function card(tree: ReactNode, heading: string): string {
  const found = nodes(tree).find((node) => node.type === 'div' && String(node.props.className).includes('rounded-2xl')
    && nodes(node).some((inner) => inner.type === 'h2' && text(inner) === heading));
  if (!found) throw new Error(`no card headed ${heading}`);
  return text(found);
}

/** The control a Field wraps, found by the label the user reads. */
function field(scope: ReactNode, label: string): Node {
  const wrapper = nodes(scope).find((node) => node.type === 'label' && Array.isArray(node.props.children) && node.props.children[0] === label);
  if (!wrapper) throw new Error(`no field labelled ${label}`);
  const control = nodes(wrapper.props.children as ReactNode).find((node) => node.type === 'input' || node.type === 'select' || node.type === 'textarea');
  if (!control) throw new Error(`field ${label} holds no control`);
  return control;
}
const options = (select: Node) => nodes(select.props.children as ReactNode).filter((node) => node.type === 'option').map((node) => [node.props.value, text(node)]);

const EVENT_DIALOG = t('sports.addSportsEvent');
const TEAM_DIALOG = t('sports.addTeam');
const GAME_DIALOG = t('sports.logGameResult');
const VIEW_SCHEDULE = t('sports.viewFullSchedule');

/** Find a field in the open dialog on a fresh render, and type or pick in it. */
function enter(title: string, label: string, value: string): Node {
  const control = field(dialog(screen(), title), label);
  change(control, value);
  return control;
}
/** The dialog's own save button: the last button inside it. */
function saveButton(title: string): Node {
  const buttons = nodes(dialog(screen(), title)).filter((node) => node.type === 'button');
  return buttons[buttons.length - 1];
}
const openEvent = async () => { await click(byName(screen(), t('sports.addEvent'), 'button')); };
const openTeam = async () => { await click(byName(screen(), t('sports.addTeam'), 'button')); };
const openGame = async () => { await click(byName(screen(), t('sports.addResult'), 'button')); };
/** The event dialog with the two fields a save needs. */
async function startEvent() {
  await openEvent();
  enter(EVENT_DIALOG, t('sports.title'), 'Regional final');
  enter(EVENT_DIALOG, t('sports.dateAmpTime'), '2026-10-20T17:30');
}
async function startTeam() {
  await openTeam();
  enter(TEAM_DIALOG, t('sports.sport'), 'Hockey');
  enter(TEAM_DIALOG, t('sports.teamName'), 'Ice Owls');
}
async function startGame() {
  db.seed('teams', [THUNDER, HAWKS]);
  await openGame();
  enter(GAME_DIALOG, t('sports.team'), 'team-2');
  enter(GAME_DIALOG, t('sports.opponent'), 'Storm FC');
  enter(GAME_DIALOG, t('sports.date'), '2026-10-03');
}
const inserting = (table: string) => (name: string, calls: FaultCall[]) => (name === table && calls.some((c) => c.method === 'insert') ? fail : null);

describe('the sports hub', () => {
  describe('the page', () => {
    it('CONTROL-DA845F068581 the header Add Event button opens the add-event dialog', async () => {
      db.seed('sports_events', [PRACTICE]);
      const tree = screen();
      expect(dialogTitles(tree)).toEqual([]);
      // With an event listed there is no empty state, so the header's is the only one.
      const buttons = allByName(tree, t('sports.addEvent'), 'button');
      expect(buttons).toHaveLength(1);
      expect(buttons[0].props.disabled).toBe(false);

      await click(buttons[0]);

      expect(dialogTitles(screen())).toEqual([EVENT_DIALOG]);
    });

    it('CONTROL-6C669A081EBC each tab shows its own sections, and Overview shows them all', async () => {
      const upcoming = t('sports.upcomingEvents'); const teams = t('sports.myTeams'); const results = t('sports.recentResults');
      const standings = t('sports.teamStandings');
      const sidebar = [t('sports.upcomingGames'), standings, t('sports.quickActions'), t('sports.sportsNews')];
      const first = screen();
      expect(nodes(first).filter((node) => String(node.props.className).split(' ').includes('tab-item')).map((node) => text(node)))
        .toEqual(['Overview', 'Teams', 'Schedule', 'Standings']);
      expect(activeTab(first)).toEqual(['Overview']);
      expect(headings(first)).toEqual([upcoming, teams, results, ...sidebar]);
      expect(has(first, t('sports.statActiveTeams'))).toBe(true);

      await click(tab(first, 'sportsModule.teams'));
      expect(activeTab(screen())).toEqual(['Teams']);
      expect(headings(screen())).toEqual([teams, ...sidebar]);
      expect(has(screen(), t('sports.statActiveTeams'))).toBe(false);

      await click(tab(screen(), 'sportsModule.schedule'));
      expect(activeTab(screen())).toEqual(['Schedule']);
      expect(headings(screen())).toEqual([upcoming, ...sidebar]);

      // Standings moves the standings table out of the sidebar into the page.
      await click(tab(screen(), 'sportsModule.standings'));
      expect(activeTab(screen())).toEqual(['Standings']);
      expect(headings(screen())).toEqual([standings, results, t('sports.upcomingGames'), t('sports.quickActions'), t('sports.sportsNews')]);

      await click(tab(screen(), 'sportsModule.overview'));
      expect(activeTab(screen())).toEqual(['Overview']);
      expect(headings(screen())).toEqual([upcoming, teams, results, ...sidebar]);
    });
  });

  describe('the upcoming events card', () => {
    it('CONTROL-BCEB11F0E12E the "View full schedule" link in the card header switches to the Schedule tab', async () => {
      const tree = screen();
      expect(activeTab(tree)).toEqual(['Overview']);
      const link = withClass(allByName(tree, VIEW_SCHEDULE, 'button'), 'gap-1').filter((node) => !String(node.props.className).includes('mx-auto'));
      expect(link).toHaveLength(1);

      await click(link[0]);

      expect(activeTab(screen())).toEqual(['Schedule']);
      expect(headings(screen())).not.toContain(t('sports.myTeams'));
    });

    it('CONTROL-D70090FCCD3B with no events, the empty state says so and its Add Event button opens the add-event dialog', async () => {
      const tree = screen();
      expect(has(tree, t('sports.noUpcomingEvents'))).toBe(true);
      const buttons = allByName(tree, t('sports.addEvent'), 'button');
      // The header's, then the empty state's.
      expect(buttons).toHaveLength(2);

      await click(buttons[1]);

      expect(dialogTitles(screen())).toEqual([EVENT_DIALOG]);
    });

    it('lists what is ahead, dated on the family clock, and nothing already played', () => {
      db.seed('sports_events', [PRACTICE, HOME_GAME, { id: 'event-0', title: 'Last week', starts_at: '2026-10-03T18:00:00+00:00' }]);
      // 01:00 UTC on the 12th is 6 PM on the 11th in Los Angeles.
      expect(eventRows(screen())).toEqual([
        ['⚽Evening practiceThunder FC', 'Ben LovelaceBen', 'Soccer', 'Oct 116:00 PM', 'Field 3', 'practice', ''],
        ['🏀Home game', '—', 'Basketball', 'Oct 151:00 PM', '—', 'game', ''],
      ]);
      expect(has(screen(), t('sports.noUpcomingEvents'))).toBe(false);
    });

    // Seven events ahead, a day apart from the 11th, then one in three weeks.
    const BUSY = [
      ...Array.from({ length: 7 }, (_, i) => ({ id: `busy-${i + 1}`, title: `Match ${i + 1}`, starts_at: `2026-10-${11 + i}T18:00:00+00:00` })),
      { id: 'busy-8', title: 'Season final', starts_at: '2026-10-31T18:00:00+00:00' },
    ];
    const titles = (tree: ReactNode) => eventRows(tree).map((row) => row[0].replace('🏆', ''));
    const ALL_TITLES = ['Match 1', 'Match 2', 'Match 3', 'Match 4', 'Match 5', 'Match 6', 'Match 7', 'Season final'];

    it('Overview lists the first five events with a "Show all" toggle that names how many there are', async () => {
      db.seed('sports_events', BUSY);
      const first = screen();
      expect(titles(first)).toEqual(ALL_TITLES.slice(0, 5));
      const more = byName(first, t('listToggle.showAll', { n: 8 }), 'button');
      expect(text(more)).toBe('Show all 8');
      expect(more.props['aria-expanded']).toBe(false);

      await click(more);

      const open = screen();
      expect(titles(open)).toEqual(ALL_TITLES);
      expect(allByName(open, t('listToggle.showAll', { n: 8 }), 'button')).toEqual([]);
      const fewer = byName(open, t('listToggle.showFewer'), 'button');
      expect(fewer.props['aria-expanded']).toBe(true);

      // An event past the fifth can be deleted now that it has a row.
      await click(byName(open, t('sportsModule.deleteEventTitle', { title: 'Match 7' }), 'button'));
      expect(db.table('sports_events').map((row) => row.id)).not.toContain('busy-7');
      expect(titles(screen())).toEqual(ALL_TITLES.filter((title) => title !== 'Match 7'));

      await click(byName(screen(), t('listToggle.showFewer'), 'button'));
      expect(titles(screen())).toEqual(ALL_TITLES.slice(0, 5));
    });

    it('with five events or fewer there is nothing more to show, so no toggle', () => {
      db.seed('sports_events', BUSY.slice(0, 5));
      const tree = screen();
      expect(titles(tree)).toEqual(ALL_TITLES.slice(0, 5));
      expect(allByName(tree, /^Show all/, 'button')).toEqual([]);
      expect(allByName(tree, t('listToggle.showFewer'), 'button')).toEqual([]);
    });

    it('the Schedule tab is the full schedule: every event ahead, with no toggle', async () => {
      db.seed('sports_events', BUSY);
      await click(tab(screen(), 'sportsModule.schedule'));
      const tree = screen();
      expect(titles(tree)).toEqual(ALL_TITLES);
      expect(allByName(tree, /^Show all/, 'button')).toEqual([]);
      expect(allByName(tree, t('listToggle.showFewer'), 'button')).toEqual([]);
    });

    const stat = (tree: ReactNode) => {
      const tile = withClass(nodes(tree), 'stat-card').find((node) => has(node, t('sports.upcomingEvents')));
      if (!tile) throw new Error('no Upcoming Events stat');
      return text(tile);
    };

    it('the Upcoming Events stat captioned "Next 14 days" counts the events in the next 14 days', () => {
      expect(t('familySports.next14Days')).toBe('Next 14 days');
      // Now is Oct 10, 15:00 UTC. Seven fall inside the window; the final on the 31st does not.
      db.seed('sports_events', [...BUSY, { id: 'past', title: 'Last week', starts_at: '2026-10-03T18:00:00+00:00' }]);
      expect(stat(screen())).toBe('7Upcoming EventsNext 14 days');
    });

    it('the 14 days are counted from now: an event 14 days ahead to the minute is listed but not counted', () => {
      // Now is Oct 10, 15:00 UTC, so the window closes on the 24th at 15:00 UTC.
      db.seed('sports_events', [
        { id: 'in', title: 'Just inside', starts_at: '2026-10-24T14:59:00+00:00' },
        { id: 'out', title: 'Just outside', starts_at: '2026-10-24T15:00:00+00:00' },
      ]);
      expect(stat(screen())).toBe('1Upcoming EventsNext 14 days');
      expect(titles(screen())).toEqual(['Just inside', 'Just outside']);
    });

    it('CONTROL-78234F2BD75D the row button, named for the event, deletes that event once confirmed and reports a refusal', async () => {
      db.seed('sports_events', [PRACTICE, HOME_GAME]);
      const name = t('sportsModule.deleteEventTitle', { title: 'Evening practice' });
      expect(name).toBe('Delete “Evening practice”?');
      const button = byName(screen(), name, 'button');
      expect(button.props.type).toBe('button');

      // Declined: nothing is removed.
      h.confirmAnswer = false;
      await click(button);
      expect(asked).toEqual([{ title: name, confirmLabel: t('sportsModule.delete') }]);
      expect(db.table('sports_events').map((row) => row.id)).toEqual(['event-1', 'event-2']);
      expect(h.toasts).toEqual({ success: [], error: [] });

      // A delete the database refuses is reported and the row stays on screen.
      h.confirmAnswer = true;
      faultOn = (table, calls) => (table === 'sports_events' && calls.some((c) => c.method === 'delete') ? fail : null);
      await click(byName(screen(), name, 'button'));
      expect(h.toasts.error).toEqual([describeDbError(fail)]);
      expect(eventRows(screen()).map((row) => row[0])).toEqual(['⚽Evening practiceThunder FC', '🏀Home game']);
      faultOn = null;

      // Confirmed: that event goes, in this family only, and the other stays.
      await click(byName(screen(), name, 'button'));
      expect(db.table('sports_events').map((row) => row.id)).toEqual(['event-2']);
      expect(h.toasts.success).toEqual([t('sportsModule.eventDeleted')]);
      const after = screen();
      expect(eventRows(after).map((row) => row[0])).toEqual(['🏀Home game']);
      expect(allByName(after, name, 'button')).toEqual([]);

      // A delete that matched no row (already gone, or RLS) is not "deleted".
      const other = t('sportsModule.deleteEventTitle', { title: 'Home game' });
      const stale = byName(after, other, 'button');
      db.replace('sports_events', []);
      await click(stale);
      expect(h.toasts.error).toEqual([describeDbError(fail), t('errors.thatChangeWasNotSaved')]);
      expect(h.toasts.success).toHaveLength(1);
    });

    it('CONTROL-3C50493AADF7 the "View full schedule" link under the table switches to the Schedule tab', async () => {
      db.seed('sports_events', [PRACTICE]);
      const tree = screen();
      expect(activeTab(tree)).toEqual(['Overview']);
      const link = withClass(allByName(tree, VIEW_SCHEDULE, 'button'), 'mx-auto');
      expect(link).toHaveLength(1);

      await click(link[0]);

      const after = screen();
      expect(activeTab(after)).toEqual(['Schedule']);
      expect(headings(after)).not.toContain(t('sports.recentResults'));
      expect(eventRows(after)).toHaveLength(1);
    });
  });

  describe('the teams and results cards', () => {
    it('CONTROL-492D65AE3C3B the Add Team button in the My Teams header opens the add-team dialog', async () => {
      db.seed('teams', [THUNDER]);
      const tree = screen();
      // The coach's name and the athlete's first name are on the team's line.
      expect(card(tree, t('sports.myTeams'))).toContain('Thunder FCSoccer · Ben · Fall 20260-0Coach: Smith');
      const buttons = allByName(tree, t('sports.addTeam'), 'button');
      expect(buttons).toHaveLength(1);

      await click(buttons[0]);

      expect(dialogTitles(screen())).toEqual([TEAM_DIALOG]);
    });

    it('CONTROL-11C5FD3C6A33 with no teams, the empty state says so and its Add Team button opens the add-team dialog', async () => {
      const tree = screen();
      expect(has(tree, t('sports.noTeamsYet'))).toBe(true);
      const buttons = allByName(tree, t('sports.addTeam'), 'button');
      expect(buttons).toHaveLength(2);

      await click(buttons[1]);

      expect(dialogTitles(screen())).toEqual([TEAM_DIALOG]);
    });

    it('CONTROL-F0C224A20F45 the Add Result button in the Recent Results header opens the log-result dialog', async () => {
      db.seed('teams', [THUNDER]);
      db.seed('game_results', [{ id: 'game-1', team_id: 'team-1', opponent: 'Rovers', our_score: 2, their_score: 2, result: 'tie', date: '2026-10-01' }]);
      const tree = screen();
      expect(card(tree, t('sports.recentResults'))).toContain('TThunder FC vs RoversSoccer · Oct 12-2');
      const buttons = allByName(tree, t('sports.addResult'), 'button');
      expect(buttons).toHaveLength(1);

      await click(buttons[0]);

      expect(dialogTitles(screen())).toEqual([GAME_DIALOG]);
    });

    it('CONTROL-6EC4F419D26D with no results, the empty state says so and its Add Result button opens the log-result dialog', async () => {
      const tree = screen();
      expect(has(tree, t('sports.noGameResults'))).toBe(true);
      const buttons = allByName(tree, t('sports.addResult'), 'button');
      expect(buttons).toHaveLength(2);

      await click(buttons[1]);

      expect(dialogTitles(screen())).toEqual([GAME_DIALOG]);
    });
  });

  describe('the sidebar', () => {
    it('CONTROL-A1A097B5CB3C "View schedule" above the upcoming games switches to the Schedule tab', async () => {
      db.seed('sports_events', [PRACTICE, HOME_GAME]);
      await click(tab(screen(), 'sportsModule.teams'));
      const tree = screen();
      expect(activeTab(tree)).toEqual(['Teams']);
      // Games and tournaments only: the practice is not an upcoming game.
      expect(card(tree, t('sports.upcomingGames'))).toContain('Oct15Home game1:00 PM');
      expect(card(tree, t('sports.upcomingGames'))).not.toContain('Evening practice');

      await click(byName(tree, t('sports.viewScheduleRarr'), 'button'));

      expect(activeTab(screen())).toEqual(['Schedule']);
      expect(headings(screen())[0]).toBe(t('sports.upcomingEvents'));
    });

    it('CONTROL-A76BF778496B "View all" above the standings switches to the Standings tab', async () => {
      db.seed('teams', [THUNDER, HAWKS]);
      db.seed('game_results', [
        { id: 'game-1', team_id: 'team-1', opponent: 'Rovers', result: 'win', date: '2026-10-01' },
        { id: 'game-2', team_id: 'team-1', opponent: 'Storm', result: 'loss', date: '2026-10-02' },
        { id: 'game-3', team_id: 'team-2', opponent: 'Jets', result: 'win', date: '2026-10-03' },
      ]);
      await click(tab(screen(), 'sportsModule.teams'));
      const tree = screen();
      expect(activeTab(tree)).toEqual(['Teams']);
      // Best record first.
      expect(eventRows(tree)).toEqual([['1', 'Hawks', '1', '0', '0', '1.000'], ['2', 'Thunder FC', '1', '1', '0', '0.500']]);

      await click(byName(tree, t('sports.viewAllRarr'), 'button'));

      const after = screen();
      expect(activeTab(after)).toEqual(['Standings']);
      expect(headings(after).slice(0, 2)).toEqual([t('sports.teamStandings'), t('sports.recentResults')]);
      expect(eventRows(after)).toEqual([['1', 'Hawks', '1', '0', '0', '1.000'], ['2', 'Thunder FC', '1', '1', '0', '0.500']]);
    });

    it('CONTROL-17D4D01F5180 the four quick actions open the event, team and result dialogs and the Schedule tab', async () => {
      const quick = (name: string) => {
        const found = withClass(allByName(screen(), name, 'button'), 'w-full').filter((node) => String(node.props.className).includes('justify-between'));
        expect(found).toHaveLength(1);
        return found[0];
      };
      const close = (title: string) => { (dialog(screen(), title).props.onClose as () => void)(); };

      await click(quick(t('sportsModule.addAGameOrEvent')));
      expect(dialogTitles(screen())).toEqual([EVENT_DIALOG]);
      close(EVENT_DIALOG);

      await click(quick(t('sportsModule.addATeam')));
      expect(dialogTitles(screen())).toEqual([TEAM_DIALOG]);
      close(TEAM_DIALOG);

      await click(quick(t('sportsModule.logGameResult')));
      expect(dialogTitles(screen())).toEqual([GAME_DIALOG]);
      close(GAME_DIALOG);
      expect(dialogTitles(screen())).toEqual([]);

      await click(tab(screen(), 'sportsModule.teams'));
      expect(activeTab(screen())).toEqual(['Teams']);
      await click(quick(t('sportsModule.viewFullSchedule')));
      expect(activeTab(screen())).toEqual(['Schedule']);
    });

    it('CONTROL-B182B6000DBF Ask AI opens the sports assistant, sends the question typed, and shows the answer or the error', async () => {
      const meta = INSIGHT_META.sports;
      const ask = allByName(screen(), meta.label, 'button').filter((node) => text(node).trim() === t('sports.askAi'));
      expect(ask).toHaveLength(1);

      await click(ask[0]);

      expect(dialogTitles(screen())).toEqual([meta.title]);
      // Nothing is sent until the member asks.
      expect(fetched).not.toHaveBeenCalled();
      const question = field(dialog(screen(), meta.title), t('aiInsight.focusOptional'));
      expect(question.type).toBe('textarea');
      change(question, '  What should Ben practise?  ');
      const generate = byName(dialog(screen(), meta.title), 'Generate', 'button');
      expect(generate.props.disabled).toBe(false);
      await click(generate);

      expect(fetched).toHaveBeenCalledTimes(1);
      const [url, init] = fetched.mock.calls[0] as [string, { method: string; body: string }];
      expect(url).toBe('/api/ai/insights');
      expect(init.method).toBe('POST');
      expect(JSON.parse(init.body)).toEqual({ kind: 'sports', params: {}, question: 'What should Ben practise?' });
      expect(has(dialog(screen(), meta.title), 'Stretch before Saturday.')).toBe(true);

      // A refusal from the route is shown, and the old answer is not left up.
      fetched.mockResolvedValueOnce({ ok: false, json: async () => ({ error: 'AI limit reached for today.' }) });
      await click(byName(dialog(screen(), meta.title), 'Regenerate', 'button'));
      expect(has(dialog(screen(), meta.title), 'AI limit reached for today.')).toBe(true);
      expect(has(dialog(screen(), meta.title), 'Stretch before Saturday.')).toBe(false);

      (dialog(screen(), meta.title).props.onClose as () => void)();
      expect(dialogTitles(screen())).toEqual([]);
    });
  });

  describe('the add-event dialog', () => {
    it('CONTROL-E1DB75AF2963 closing the dialog takes it off the screen and saves nothing', async () => {
      await startEvent();
      expect(dialogTitles(screen())).toEqual([EVENT_DIALOG]);

      (dialog(screen(), EVENT_DIALOG).props.onClose as () => void)();

      expect(dialogTitles(screen())).toEqual([]);
      expect(db.table('sports_events')).toEqual([]);
    });

    it('CONTROL-A58B776816B8 the Title typed is the event saved and the name on its row', async () => {
      await openEvent();
      const title = enter(EVENT_DIALOG, t('sports.title'), 'Regional final');
      expect(title.type).toBe('input');
      expect(title.props.value).toBe('');
      expect(field(dialog(screen(), EVENT_DIALOG), t('sports.title')).props.value).toBe('Regional final');
      enter(EVENT_DIALOG, t('sports.dateAmpTime'), '2026-10-20T17:30');

      await click(saveButton(EVENT_DIALOG));

      expect(db.table('sports_events')).toHaveLength(1);
      expect(db.table('sports_events')[0]).toMatchObject({ family_id: FAMILY, created_by: 'user-1', title: 'Regional final', sport: null, team: null, location: null, member_id: null });
      expect(eventRows(screen()).map((row) => row[0])).toEqual(['🏆Regional final']);
    });

    it('CONTROL-AEA3B507E04A the Type picked is saved and shown on the row, and a tournament counts as an upcoming game', async () => {
      await startEvent();
      const type = field(dialog(screen(), EVENT_DIALOG), t('sports.type'));
      expect(type.type).toBe('select');
      expect(type.props.value).toBe('game');
      expect(options(type).map(([value]) => value)).toEqual(['game', 'practice', 'tournament', 'scrimmage', 'meeting', 'tryout', 'camp', 'other']);
      change(type, 'tournament');
      expect(field(dialog(screen(), EVENT_DIALOG), t('sports.type')).props.value).toBe('tournament');

      await click(saveButton(EVENT_DIALOG));

      expect(db.table('sports_events')[0]).toMatchObject({ event_type: 'tournament' });
      expect(eventRows(screen()).map((row) => row[5])).toEqual(['tournament']);
      expect(card(screen(), t('sports.upcomingGames'))).toContain('Regional final');
    });

    it('CONTROL-72F19F1748D1 the Sport typed is saved and shown on the row with its emoji', async () => {
      await startEvent();
      const sport = enter(EVENT_DIALOG, t('sports.sport'), 'Tennis');
      expect(sport.type).toBe('input');
      expect(field(dialog(screen(), EVENT_DIALOG), t('sports.sport')).props.value).toBe('Tennis');

      await click(saveButton(EVENT_DIALOG));

      expect(db.table('sports_events')[0]).toMatchObject({ sport: 'Tennis' });
      expect(eventRows(screen()).map((row) => [row[0], row[2]])).toEqual([['🎾Regional final', 'Tennis']]);
    });

    it('CONTROL-8B6B08EC5150 the Team Name typed is saved and shown under the event title', async () => {
      await startEvent();
      const team = enter(EVENT_DIALOG, t('sports.teamName'), 'Net Ninjas');
      expect(team.type).toBe('input');
      expect(field(dialog(screen(), EVENT_DIALOG), t('sports.teamName')).props.value).toBe('Net Ninjas');

      await click(saveButton(EVENT_DIALOG));

      expect(db.table('sports_events')[0]).toMatchObject({ team: 'Net Ninjas' });
      expect(eventRows(screen()).map((row) => row[0])).toEqual(['🏆Regional finalNet Ninjas']);
    });

    it('CONTROL-9E72C95E73AE the Athlete picked from the family is saved and shown on the row', async () => {
      await startEvent();
      const athlete = field(dialog(screen(), EVENT_DIALOG), t('sports.athlete'));
      expect(athlete.type).toBe('select');
      expect(athlete.props.value).toBe('');
      expect(options(athlete)).toEqual([['', 'All'], ['member-1', 'Ada Lovelace'], ['member-2', 'Ben Lovelace']]);
      change(athlete, 'member-2');
      expect(field(dialog(screen(), EVENT_DIALOG), t('sports.athlete')).props.value).toBe('member-2');

      await click(saveButton(EVENT_DIALOG));

      expect(db.table('sports_events')[0]).toMatchObject({ member_id: 'member-2' });
      expect(eventRows(screen()).map((row) => row[1])).toEqual(['Ben LovelaceBen']);
    });

    it('CONTROL-66691230D5C7 the Date & Time entered is a time on the family clock, saved as that instant and shown as entered', async () => {
      await openEvent();
      enter(EVENT_DIALOG, t('sports.title'), 'Regional final');
      const when = enter(EVENT_DIALOG, t('sports.dateAmpTime'), '2026-10-20T17:30');
      expect(when.type).toBe('input');
      expect(when.props.type).toBe('datetime-local');
      expect(field(dialog(screen(), EVENT_DIALOG), t('sports.dateAmpTime')).props.value).toBe('2026-10-20T17:30');

      await click(saveButton(EVENT_DIALOG));

      // 5:30 PM in Los Angeles (PDT), whatever zone the device is in.
      expect(db.table('sports_events')[0]).toMatchObject({ starts_at: '2026-10-21T00:30:00.000Z' });
      expect(eventRows(screen()).map((row) => row[3])).toEqual(['Oct 205:30 PM']);
    });

    it('a date that does not exist is refused with an error and nothing is saved', async () => {
      await openEvent();
      enter(EVENT_DIALOG, t('sports.title'), 'Regional final');
      enter(EVENT_DIALOG, t('sports.dateAmpTime'), '2027-02-30T10:00');

      await click(saveButton(EVENT_DIALOG));

      expect(h.toasts).toEqual({ success: [], error: [t('sportsModule.failedToSaveEvent')] });
      expect(db.table('sports_events')).toEqual([]);
      expect(dialogTitles(screen())).toEqual([EVENT_DIALOG]);
    });

    it('CONTROL-1481E873F0D6 the Location typed is saved and shown on the row', async () => {
      await startEvent();
      const location = enter(EVENT_DIALOG, t('sports.location'), 'Riverside Park');
      expect(location.type).toBe('input');
      expect(field(dialog(screen(), EVENT_DIALOG), t('sports.location')).props.value).toBe('Riverside Park');

      await click(saveButton(EVENT_DIALOG));

      expect(db.table('sports_events')[0]).toMatchObject({ location: 'Riverside Park' });
      expect(eventRows(screen()).map((row) => row[4])).toEqual(['Riverside Park']);
    });

    it('CONTROL-478F979B22D1 Add Event is disabled until a title and a time are given, shows Saving while it writes, then closes with a toast; a failed write keeps the dialog and what was typed', async () => {
      await openEvent();
      expect(text(saveButton(EVENT_DIALOG)).trim()).toBe('Add Event');
      expect(saveButton(EVENT_DIALOG).props.disabled).toBe(true);
      enter(EVENT_DIALOG, t('sports.title'), 'Regional final');
      expect(saveButton(EVENT_DIALOG).props.disabled).toBe(true);
      enter(EVENT_DIALOG, t('sports.dateAmpTime'), '2026-10-20T17:30');
      expect(saveButton(EVENT_DIALOG).props.disabled).toBe(false);

      // The database refuses the insert: an error, and the dialog keeps its values.
      faultOn = inserting('sports_events');
      await click(saveButton(EVENT_DIALOG));
      expect(h.toasts).toEqual({ success: [], error: [t('sportsModule.failedToSaveEvent')] });
      expect(db.table('sports_events')).toEqual([]);
      expect(field(dialog(screen(), EVENT_DIALOG), t('sports.title')).props.value).toBe('Regional final');
      expect(saveButton(EVENT_DIALOG).props.disabled).toBe(false);
      faultOn = null;

      // While the write is in flight the button says so and cannot be pressed twice.
      const saved = click(saveButton(EVENT_DIALOG));
      expect(text(saveButton(EVENT_DIALOG)).trim()).toBe('Saving…');
      expect(saveButton(EVENT_DIALOG).props.disabled).toBe(true);
      await saved;

      expect(db.table('sports_events')).toHaveLength(1);
      expect(h.toasts.success).toEqual([t('sportsModule.eventAdded')]);
      expect(dialogTitles(screen())).toEqual([]);
      expect(eventRows(screen()).map((row) => row[0])).toEqual(['🏆Regional final']);
      // Reopened, the dialog is blank again.
      await openEvent();
      expect(field(dialog(screen(), EVENT_DIALOG), t('sports.title')).props.value).toBe('');
      expect(field(dialog(screen(), EVENT_DIALOG), t('sports.dateAmpTime')).props.value).toBe('');
      expect(saveButton(EVENT_DIALOG).props.disabled).toBe(true);
    });
  });

  describe('the add-team dialog', () => {
    it('CONTROL-AAF7C681DDCB closing the dialog takes it off the screen and saves nothing', async () => {
      await startTeam();
      expect(dialogTitles(screen())).toEqual([TEAM_DIALOG]);

      (dialog(screen(), TEAM_DIALOG).props.onClose as () => void)();

      expect(dialogTitles(screen())).toEqual([]);
      expect(db.table('teams')).toEqual([]);
    });

    it('CONTROL-A6D64E0C9F66 the Sport typed is saved and shown on the team line with its emoji', async () => {
      await openTeam();
      const sport = enter(TEAM_DIALOG, t('sports.sport'), 'Hockey');
      expect(sport.type).toBe('input');
      expect(field(dialog(screen(), TEAM_DIALOG), t('sports.sport')).props.value).toBe('Hockey');
      enter(TEAM_DIALOG, t('sports.teamName'), 'Ice Owls');

      await click(saveButton(TEAM_DIALOG));

      expect(db.table('teams')[0]).toMatchObject({ sport: 'Hockey' });
      expect(card(screen(), t('sports.myTeams'))).toContain('🏒Ice OwlsHockey0-0');
    });

    it('CONTROL-5FF07BE2F791 the Team Name typed is the team saved, active, and listed', async () => {
      await openTeam();
      enter(TEAM_DIALOG, t('sports.sport'), 'Hockey');
      const name = enter(TEAM_DIALOG, t('sports.teamName'), 'Ice Owls');
      expect(name.type).toBe('input');
      expect(field(dialog(screen(), TEAM_DIALOG), t('sports.teamName')).props.value).toBe('Ice Owls');

      await click(saveButton(TEAM_DIALOG));

      expect(db.table('teams')).toHaveLength(1);
      expect(db.table('teams')[0]).toMatchObject({ family_id: FAMILY, created_by: 'user-1', team_name: 'Ice Owls', is_active: true, season: null, coach: null, member_id: null });
      expect(card(screen(), t('sports.myTeams'))).toContain('Ice Owls');
      expect(has(screen(), t('sports.noTeamsYet'))).toBe(false);
    });

    it('CONTROL-9ED021C656C7 the Season typed is saved and shown on the team line', async () => {
      await startTeam();
      const season = enter(TEAM_DIALOG, t('sports.season'), 'Winter 2027');
      expect(season.type).toBe('input');
      expect(field(dialog(screen(), TEAM_DIALOG), t('sports.season')).props.value).toBe('Winter 2027');

      await click(saveButton(TEAM_DIALOG));

      expect(db.table('teams')[0]).toMatchObject({ season: 'Winter 2027' });
      expect(card(screen(), t('sports.myTeams'))).toContain('Hockey · Winter 2027');
    });

    it('CONTROL-FDC46F497EB8 the Coach typed is saved and shown beside the team record', async () => {
      await startTeam();
      const coach = enter(TEAM_DIALOG, t('sports.coach'), 'Okafor');
      expect(coach.type).toBe('input');
      expect(field(dialog(screen(), TEAM_DIALOG), t('sports.coach')).props.value).toBe('Okafor');

      await click(saveButton(TEAM_DIALOG));

      expect(db.table('teams')[0]).toMatchObject({ coach: 'Okafor' });
      expect(card(screen(), t('sports.myTeams'))).toContain('0-0Coach: Okafor');
    });

    it('CONTROL-DA0BC942A48E the Athlete picked from the family is saved and named on the team line', async () => {
      await startTeam();
      const athlete = field(dialog(screen(), TEAM_DIALOG), t('sports.athlete'));
      expect(athlete.type).toBe('select');
      expect(athlete.props.value).toBe('');
      expect(options(athlete)).toEqual([['', t('sports.selectAthlete')], ['member-1', 'Ada Lovelace'], ['member-2', 'Ben Lovelace']]);
      change(athlete, 'member-2');
      expect(field(dialog(screen(), TEAM_DIALOG), t('sports.athlete')).props.value).toBe('member-2');

      await click(saveButton(TEAM_DIALOG));

      expect(db.table('teams')[0]).toMatchObject({ member_id: 'member-2' });
      expect(card(screen(), t('sports.myTeams'))).toContain('Hockey · Ben');
    });

    it('CONTROL-C659905B1D0E Add Team is disabled until a sport and a name are given, shows Saving while it writes, then closes with a toast; a failed write keeps the dialog and what was typed', async () => {
      await openTeam();
      expect(text(saveButton(TEAM_DIALOG)).trim()).toBe('Add Team');
      expect(saveButton(TEAM_DIALOG).props.disabled).toBe(true);
      enter(TEAM_DIALOG, t('sports.sport'), 'Hockey');
      expect(saveButton(TEAM_DIALOG).props.disabled).toBe(true);
      enter(TEAM_DIALOG, t('sports.teamName'), 'Ice Owls');
      expect(saveButton(TEAM_DIALOG).props.disabled).toBe(false);

      faultOn = inserting('teams');
      await click(saveButton(TEAM_DIALOG));
      expect(h.toasts).toEqual({ success: [], error: [t('sportsModule.failedToAddTeam')] });
      expect(db.table('teams')).toEqual([]);
      expect(field(dialog(screen(), TEAM_DIALOG), t('sports.teamName')).props.value).toBe('Ice Owls');
      expect(saveButton(TEAM_DIALOG).props.disabled).toBe(false);
      faultOn = null;

      const saved = click(saveButton(TEAM_DIALOG));
      expect(text(saveButton(TEAM_DIALOG)).trim()).toBe('Saving…');
      expect(saveButton(TEAM_DIALOG).props.disabled).toBe(true);
      await saved;

      expect(db.table('teams')).toHaveLength(1);
      expect(h.toasts.success).toEqual([t('sportsModule.teamAdded')]);
      expect(dialogTitles(screen())).toEqual([]);
      expect(card(screen(), t('sports.myTeams'))).toContain('Ice Owls');
      await openTeam();
      expect(field(dialog(screen(), TEAM_DIALOG), t('sports.teamName')).props.value).toBe('');
      expect(field(dialog(screen(), TEAM_DIALOG), t('sports.sport')).props.value).toBe('');
    });
  });

  describe('the log-result dialog', () => {
    it('CONTROL-E1D792AC149E closing the dialog takes it off the screen and saves nothing', async () => {
      await startGame();
      expect(dialogTitles(screen())).toEqual([GAME_DIALOG]);

      (dialog(screen(), GAME_DIALOG).props.onClose as () => void)();

      expect(dialogTitles(screen())).toEqual([]);
      expect(db.table('game_results')).toEqual([]);
    });

    it('CONTROL-7AE9E5D7A159 the Team picked from the active teams is the team the result and the standings count for', async () => {
      db.seed('teams', [THUNDER, HAWKS, { id: 'team-3', team_name: 'Old Boys', sport: 'Rugby', is_active: false, created_at: '2026-08-01T00:00:00Z' }]);
      await openGame();
      const team = field(dialog(screen(), GAME_DIALOG), t('sports.team'));
      expect(team.type).toBe('select');
      expect(team.props.value).toBe('');
      expect(options(team)).toEqual([['', t('sports.selectTeam')], ['team-1', 'Thunder FC (Soccer)'], ['team-2', 'Hawks (Basketball)']]);
      change(team, 'team-2');
      expect(field(dialog(screen(), GAME_DIALOG), t('sports.team')).props.value).toBe('team-2');
      enter(GAME_DIALOG, t('sports.opponent'), 'Storm FC');
      enter(GAME_DIALOG, t('sports.date'), '2026-10-03');

      await click(saveButton(GAME_DIALOG));

      expect(db.table('game_results')).toHaveLength(1);
      expect(db.table('game_results')[0]).toMatchObject({ family_id: FAMILY, created_by: 'user-1', team_id: 'team-2', notes: null });
      const after = screen();
      expect(card(after, t('sports.recentResults'))).toContain('Hawks vs Storm FCBasketball');
      expect(eventRows(after)).toEqual([['1', 'Hawks', '1', '0', '0', '1.000']]);
      expect(card(after, t('sports.myTeams'))).toContain('Hawks');
      expect(card(after, t('sports.myTeams'))).toContain('Basketball1-0');
    });

    it('CONTROL-F7A93CB14850 the Opponent typed is saved and named on the result line', async () => {
      await startGame();
      const opponent = enter(GAME_DIALOG, t('sports.opponent'), 'Northside Jets');
      expect(opponent.type).toBe('input');
      expect(field(dialog(screen(), GAME_DIALOG), t('sports.opponent')).props.value).toBe('Northside Jets');

      await click(saveButton(GAME_DIALOG));

      expect(db.table('game_results')[0]).toMatchObject({ opponent: 'Northside Jets' });
      expect(card(screen(), t('sports.recentResults'))).toContain('Hawks vs Northside Jets');
    });

    it('CONTROL-DF9A1B7AAD0F Our Score entered is saved as a number and shown first in the score', async () => {
      await startGame();
      const ours = enter(GAME_DIALOG, t('sports.ourScore'), '7');
      expect(ours.type).toBe('input');
      expect(ours.props.type).toBe('number');
      expect(ours.props.min).toBe('0');
      expect(field(dialog(screen(), GAME_DIALOG), t('sports.ourScore')).props.value).toBe('7');

      await click(saveButton(GAME_DIALOG));

      expect(db.table('game_results')[0]).toMatchObject({ our_score: 7, their_score: 0 });
      expect(card(screen(), t('sports.recentResults'))).toContain('7-0');
    });

    it('CONTROL-9AE39C4E60A5 Their Score entered is saved as a number and shown second in the score', async () => {
      await startGame();
      const theirs = enter(GAME_DIALOG, t('sports.theirScore'), '4');
      expect(theirs.type).toBe('input');
      expect(theirs.props.type).toBe('number');
      expect(theirs.props.min).toBe('0');
      expect(field(dialog(screen(), GAME_DIALOG), t('sports.theirScore')).props.value).toBe('4');

      await click(saveButton(GAME_DIALOG));

      expect(db.table('game_results')[0]).toMatchObject({ our_score: 0, their_score: 4 });
      expect(card(screen(), t('sports.recentResults'))).toContain('0-4');
    });

    it('CONTROL-EE3C4D8D9212 the Date picked is saved as that calendar day and shown as that day', async () => {
      db.seed('teams', [THUNDER, HAWKS]);
      await openGame();
      enter(GAME_DIALOG, t('sports.team'), 'team-2');
      enter(GAME_DIALOG, t('sports.opponent'), 'Storm FC');
      const date = enter(GAME_DIALOG, t('sports.date'), '2026-10-01');
      expect(date.type).toBe('input');
      expect(date.props.type).toBe('date');
      expect(field(dialog(screen(), GAME_DIALOG), t('sports.date')).props.value).toBe('2026-10-01');

      await click(saveButton(GAME_DIALOG));

      // The 1st stays the 1st: a date is not an instant to shift into a zone.
      expect(db.table('game_results')[0]).toMatchObject({ date: '2026-10-01' });
      expect(card(screen(), t('sports.recentResults'))).toContain('Basketball · Oct 1');
    });

    it('CONTROL-3EFB5B4162FB the Result picked is saved, badged on the result line and counted in the standings', async () => {
      await startGame();
      const result = field(dialog(screen(), GAME_DIALOG), t('sports.result'));
      expect(result.type).toBe('select');
      expect(result.props.value).toBe('win');
      expect(options(result)).toEqual([['win', 'Win'], ['loss', 'Loss'], ['tie', 'Tie']]);
      change(result, 'loss');
      expect(field(dialog(screen(), GAME_DIALOG), t('sports.result')).props.value).toBe('loss');

      await click(saveButton(GAME_DIALOG));

      expect(db.table('game_results')[0]).toMatchObject({ result: 'loss' });
      const after = screen();
      expect(card(after, t('sports.recentResults'))).toContain('LHawks vs Storm FC');
      expect(eventRows(after)).toEqual([['1', 'Hawks', '0', '1', '0', '0.000']]);
    });

    it('CONTROL-BC67716CA95C the Notes typed are saved with the result', async () => {
      await startGame();
      const notes = enter(GAME_DIALOG, t('sports.notes'), 'Went to overtime');
      expect(notes.type).toBe('input');
      expect(field(dialog(screen(), GAME_DIALOG), t('sports.notes')).props.value).toBe('Went to overtime');

      await click(saveButton(GAME_DIALOG));

      expect(db.table('game_results')[0]).toMatchObject({ notes: 'Went to overtime' });
      // The note is shown on the result's own line, under its team and date.
      expect(card(screen(), t('sports.recentResults'))).toContain('WHawks vs Storm FCBasketball · Oct 3Went to overtime0-0');
    });

    it('the Result follows the two scores typed until the member picks one', async () => {
      await startGame();
      const shown = () => field(dialog(screen(), GAME_DIALOG), t('sports.result')).props.value;
      // One score is not a result yet.
      enter(GAME_DIALOG, t('sports.ourScore'), '1');
      expect(shown()).toBe('win');
      enter(GAME_DIALOG, t('sports.theirScore'), '4');
      expect(shown()).toBe('loss');
      enter(GAME_DIALOG, t('sports.ourScore'), '4');
      expect(shown()).toBe('tie');
      enter(GAME_DIALOG, t('sports.ourScore'), '10');
      expect(shown()).toBe('win');
      enter(GAME_DIALOG, t('sports.ourScore'), '1');
      expect(shown()).toBe('loss');

      await click(saveButton(GAME_DIALOG));

      expect(db.table('game_results')[0]).toMatchObject({ our_score: 1, their_score: 4, result: 'loss' });
      const after = screen();
      expect(card(after, t('sports.recentResults'))).toContain('LHawks vs Storm FC');
      expect(card(after, t('sports.recentResults'))).toContain('1-4');
      expect(eventRows(after)).toEqual([['1', 'Hawks', '0', '1', '0', '0.000']]);

      // A result the member picks is kept whatever the scores say (a forfeit,
      // a shoot-out), and the next dialog starts from the scores again.
      await openGame();
      enter(GAME_DIALOG, t('sports.team'), 'team-2');
      enter(GAME_DIALOG, t('sports.opponent'), 'Comets');
      enter(GAME_DIALOG, t('sports.date'), '2026-10-04');
      enter(GAME_DIALOG, t('sports.ourScore'), '2');
      enter(GAME_DIALOG, t('sports.theirScore'), '2');
      expect(shown()).toBe('tie');
      change(field(dialog(screen(), GAME_DIALOG), t('sports.result')), 'win');
      enter(GAME_DIALOG, t('sports.theirScore'), '3');
      expect(shown()).toBe('win');
      await click(saveButton(GAME_DIALOG));
      expect(db.table('game_results').find((row) => row.opponent === 'Comets')).toMatchObject({ our_score: 2, their_score: 3, result: 'win' });
      expect(card(screen(), t('sports.recentResults'))).toContain('WHawks vs Comets');

      await openGame();
      enter(GAME_DIALOG, t('sports.ourScore'), '0');
      enter(GAME_DIALOG, t('sports.theirScore'), '5');
      expect(shown()).toBe('loss');
    });

    it('CONTROL-9050792F14E9 Log Result is disabled until a team, an opponent and a date are given, shows Saving while it writes, then closes with a toast; a failed write keeps the dialog and what was typed', async () => {
      db.seed('teams', [THUNDER, HAWKS]);
      await openGame();
      expect(text(saveButton(GAME_DIALOG)).trim()).toBe('Log Result');
      expect(saveButton(GAME_DIALOG).props.disabled).toBe(true);
      enter(GAME_DIALOG, t('sports.team'), 'team-2');
      expect(saveButton(GAME_DIALOG).props.disabled).toBe(true);
      enter(GAME_DIALOG, t('sports.opponent'), 'Storm FC');
      expect(saveButton(GAME_DIALOG).props.disabled).toBe(true);
      enter(GAME_DIALOG, t('sports.date'), '2026-10-03');
      expect(saveButton(GAME_DIALOG).props.disabled).toBe(false);

      faultOn = inserting('game_results');
      await click(saveButton(GAME_DIALOG));
      expect(h.toasts).toEqual({ success: [], error: [t('sportsModule.failedToSaveResult')] });
      expect(db.table('game_results')).toEqual([]);
      expect(field(dialog(screen(), GAME_DIALOG), t('sports.opponent')).props.value).toBe('Storm FC');
      expect(saveButton(GAME_DIALOG).props.disabled).toBe(false);
      faultOn = null;

      const saved = click(saveButton(GAME_DIALOG));
      expect(text(saveButton(GAME_DIALOG)).trim()).toBe('Saving…');
      expect(saveButton(GAME_DIALOG).props.disabled).toBe(true);
      await saved;

      expect(db.table('game_results')).toHaveLength(1);
      expect(h.toasts.success).toEqual([t('sportsModule.gameResultAdded')]);
      expect(dialogTitles(screen())).toEqual([]);
      expect(card(screen(), t('sports.recentResults'))).toContain('WHawks vs Storm FCBasketball · Oct 30-0');
      await openGame();
      expect(field(dialog(screen(), GAME_DIALOG), t('sports.team')).props.value).toBe('');
      expect(field(dialog(screen(), GAME_DIALOG), t('sports.opponent')).props.value).toBe('');
      expect(field(dialog(screen(), GAME_DIALOG), t('sports.date')).props.value).toBe('');
    });
  });
});
