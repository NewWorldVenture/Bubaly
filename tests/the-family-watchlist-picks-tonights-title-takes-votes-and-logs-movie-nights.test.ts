// components/modules/watchlist-module.tsx — the Family Watchlist. One list of
// titles (watchlist_titles), one vote per member and title (watchlist_votes),
// and the movie nights the family logged (watch_sessions). "Tonight" ranks the
// list for the people on the couch, the time they have and the service they
// want. Every control on the screen and in its two dialogs is driven here the
// way a user would: click, type, pick, submit; and the outcome is read back
// from the database, the screen and the toasts.
//
// The REAL WatchlistModule, rendered with tests/helpers/module-harness.tsx
// against an InMemorySupabase. Only module boundaries are replaced: the
// realtime hook, the Supabase client, app context, toast, confirm, the locale
// provider and the UI primitives (plain host elements).
//
// All three tables are in the realtime publication (0241), so an INSERT or an
// UPDATE reaches the screen by the channel: `deliver` stands for that event. A
// DELETE does not, and the module re-reads or drops the row itself.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { describeDbError } from '@/lib/supabase/errors';
import { createInMemorySupabase, withFaults, type FaultCall } from './helpers/in-memory-supabase';
import { FAMILY, HOUSEHOLD_DEFAULTS } from './helpers/household-fixtures';
import { allByName, byName, change, click, deliver, form, has, nodes, render, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).realtimeQueryModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/ui/confirm', async () => (await import('./helpers/module-harness')).confirmModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ai/ai-insight', async () => (await import('./helpers/module-harness')).ui);
// The shared ErrorState with its retry button, so the retry is reachable as
// the user sees it.
vi.mock('@/components/ui/states', async () => {
  const { ui } = await import('./helpers/module-harness');
  const { createElement: el } = await import('react');
  return {
    ...ui,
    ErrorState: ({ message, onRetry }: { message: string; onRetry?: () => void }) => el('div', { role: 'alert' },
      message, onRetry ? el('button', { onClick: onRetry }, 'Try again') : null),
  };
});

const { WatchlistModule } = await import('@/components/modules/watchlist-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const fail = { code: 'XX000', message: 'database unavailable' };
const failed = describeDbError(fail);
const notSaved = t('errors.thatChangeWasNotSaved');

let db: ReturnType<typeof createInMemorySupabase>;
let faultOn: ((table: string, calls: FaultCall[]) => typeof fail | null) | null;

// On 2026-10-10 Ada is 40 and Ben is 10.
const ADA = { id: 'member-1', display_name: 'Ada', role: 'parent', is_active: true, color: null, birthday: '1986-02-03' };
const BEN = { id: 'member-2', display_name: 'Ben', role: 'child', is_active: true, color: null, birthday: '2016-03-04' };
const CY = { id: 'member-3', display_name: 'Cy', role: 'child', is_active: true, color: null, birthday: null };

const MOANA = { id: 'title-moana', title: 'Moana', kind: 'kids', year: 2016, age_rating: 'PG', min_age: 8, runtime_min: 100, service: 'disney', status: 'want', priority: 2, genres: ['family'] };
const ALIEN = { id: 'title-alien', title: 'Alien', kind: 'movie', year: 1979, age_rating: 'R', min_age: 15, runtime_min: 117, service: 'hulu', status: 'want', priority: 1, genres: ['horror', 'sci-fi'], external_url: 'https://example.com/alien', notes: 'Not for Ben', added_by: 'member-2' };
const EARTH = { id: 'title-earth', title: 'Planet Earth', kind: 'documentary', runtime_min: 50, service: 'netflix', status: 'watching', priority: 3 };
const UP = { id: 'title-up', title: 'Up', kind: 'kids', runtime_min: 96, service: 'disney', status: 'watched', priority: 2 };
const CATS = { id: 'title-cats', title: 'Cats', kind: 'movie', runtime_min: 110, service: 'prime', status: 'skipped', priority: 3 };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-10T15:00:00Z'));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase({ defaults: HOUSEHOLD_DEFAULTS });
  faultOn = null;
  h.db = withFaults(db, (table, calls) => faultOn?.(table, calls) ?? null);
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.confirmAnswer = true; h.timeZone = 'UTC';
  h.app.members = [ADA, BEN];
  h.app.selfMember = ADA;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

const screen = () => render(h.hooks, createElement(WatchlistModule));
const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const dialogTitles = (tree: ReactNode) => dialogs(tree).map((node) => node.props['aria-label']);
const writes = (table: string) => h.calls.filter((call) => call.table === table && call.calls.some((c) => c === 'insert' || c === 'update' || c === 'upsert' || c === 'delete'));
const failing = (table: string, method: string) => (on: string, calls: FaultCall[]) => (on === table && calls.some((c) => c.method === method) ? fail : null);

/** The control a Field wraps, found by the label the user reads. */
function field(tree: ReactNode, label: string): Node {
  const wrapper = nodes(tree).find((node) => node.type === 'label' && Array.isArray(node.props.children) && node.props.children[0] === label);
  if (!wrapper) throw new Error(`no field labelled ${label}`);
  const control = nodes(wrapper.props.children as ReactNode).find((node) => node.type === 'input' || node.type === 'select' || node.type === 'textarea');
  if (!control) throw new Error(`field ${label} holds no control`);
  return control;
}
const optionValues = (select: Node) => nodes(select.props.children as ReactNode).filter((node) => node.type === 'option').map((node) => node.props.value);
const name = (control: Node) => String(control.props.name);

/** The titles in the list below the tabs, in order. */
const listed = (tree: ReactNode) => allByName(tree, /^Edit /, 'button').map((node) => String(node.props['aria-label']).slice(5));
/** One title's row in the list. */
function row(tree: ReactNode, title: string): Node {
  const found = nodes(tree).find((node) => node.type === 'li' && allByName(node, `Edit ${title}`, 'button').length === 1);
  if (!found) throw new Error(`no row for ${title}`);
  return found;
}
/** Tonight's picks, best first, as the heading of each reads. */
const picks = (tree: ReactNode) => nodes(tree)
  .filter((node) => node.type === 'li' && allByName(node, t('watchlist.weWatchedIt'), 'button').length === 1)
  .map((node) => text(nodes(node).find((inner) => inner.type === 'p')));
const tab = (tree: ReactNode, label: string) => {
  const found = nodes(tree).find((node) => node.props.role === 'tab' && text(node).trim() === label);
  if (!found) throw new Error(`no tab ${label}`);
  return found;
};
const counter = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'span').map((node) => text(node)).filter((value) => /^\d+ titles?$/.test(value));
const pressed = (node: Node) => node.props['aria-pressed'];
const status = (tree: ReactNode) => text(nodes(tree).find((node) => node.props.role === 'status'));
const titleRow = (id: string) => db.table('watchlist_titles').find((r) => r.id === id);

/** Open a dialog from a control, and return the screen with it open. */
async function open(tree: ReactNode, label: string | RegExp, index = 0): Promise<ReactNode> {
  const controls = allByName(tree, label, 'button');
  expect(controls.length).toBeGreaterThan(index);
  await click(controls[index]);
  return screen();
}

describe('the family watchlist', () => {
  it('CONTROL-B0755E0FCC62 a failed read shows the error with a retry that re-reads all three lists', async () => {
    db.seed('watchlist_titles', [MOANA]);
    h.readErrors = { watchlist_votes: 'network down' };
    const broken = screen();
    expect(nodes(broken).find((node) => node.props.role === 'alert')).toBeTruthy();
    expect(has(broken, t('watchlistModule.couldNotLoadTheWatchlist'))).toBe(true);
    expect(listed(broken)).toEqual([]);

    await click(byName(broken, 'Try again', 'button'));

    expect(h.refreshes).toEqual(['watchlist_titles', 'watchlist_votes', 'watch_sessions']);
    const healed = screen();
    expect(nodes(healed).find((node) => node.props.role === 'alert')).toBeUndefined();
    expect(listed(healed)).toEqual(['Moana']);
  });

  it('CONTROL-510B5F3C5985 Add title in the header opens an empty add dialog', async () => {
    db.seed('watchlist_titles', [MOANA]);
    const tree = screen();
    expect(dialogs(tree)).toHaveLength(0);
    expect(allByName(tree, t('watchlist.addTitle'), 'button')).toHaveLength(1);

    await click(byName(tree, t('watchlist.addTitle'), 'button'));

    const opened = screen();
    expect(dialogTitles(opened)).toEqual(['Add to the watchlist']);
    expect(field(opened, t('watchlist.title')).props.defaultValue).toBe('');
  });

  it('CONTROL-0F1790C5CA76 an empty watchlist offers Add the first title, which opens the add dialog', async () => {
    const tree = screen();
    expect(has(tree, t('watchlist.theWatchlistIsEmpty'))).toBe(true);
    expect(has(tree, t('watchlist.addTitlesToStart'))).toBe(true);

    await click(byName(tree, t('watchlist.addTheFirstTitle'), 'button'));

    const opened = screen();
    expect(dialogTitles(opened)).toEqual(['Add to the watchlist']);
    expect(field(opened, t('watchlist.title')).props.defaultValue).toBe('');
  });

  describe('tonight', () => {
    it('CONTROL-65527B477F38 a member chip takes that person off the couch and puts them back, and the picks follow the youngest', async () => {
      db.seed('watchlist_titles', [MOANA, ALIEN]);
      const tree = screen();
      // Everyone is watching to begin with; Ben is 10, so the 15+ title is out.
      expect(pressed(byName(tree, 'Ada · 40', 'button'))).toBe(true);
      expect(pressed(byName(tree, 'Ben · 10', 'button'))).toBe(true);
      expect(picks(tree)).toEqual(['🏆 Moana (2016)']);

      await click(byName(tree, 'Ben · 10', 'button'));
      const without = screen();
      expect(pressed(byName(without, 'Ben · 10', 'button'))).toBe(false);
      expect(pressed(byName(without, 'Ada · 40', 'button'))).toBe(true);
      expect(picks(without)).toEqual(['🏆 Alien (1979)', 'Moana (2016)']);

      await click(byName(without, 'Ben · 10', 'button'));
      const back = screen();
      expect(pressed(byName(back, 'Ben · 10', 'button'))).toBe(true);
      expect(picks(back)).toEqual(['🏆 Moana (2016)']);
    });

    it('taking the last person off the couch leaves it empty and asks who is watching', async () => {
      db.seed('watchlist_titles', [MOANA]);
      await click(byName(screen(), 'Ada · 40', 'button'));
      await click(byName(screen(), 'Ben · 10', 'button'));

      const empty = screen();
      expect([pressed(byName(empty, 'Ada · 40', 'button')), pressed(byName(empty, 'Ben · 10', 'button'))]).toEqual([false, false]);
      expect(picks(empty)).toEqual([]);
      expect(status(empty)).toContain('Select who is watching before getting recommendations.');
      expect(status(empty)).toContain(t('watchlist.selectEveryoneWhoIsWatchingOnly'));

      // A night logged from the list with nobody on the couch names nobody.
      const night = await open(empty, t('itemAction.markWatched', { name: 'Moana' }));
      expect([pressed(byName(form(night), 'Ada', 'button')), pressed(byName(form(night), 'Ben', 'button'))]).toEqual([false, false]);
      await submit(form(night));
      expect(db.table('watch_sessions').map((r) => r.member_ids)).toEqual([[]]);

      // Putting one person back brings the picks back for them alone.
      await click(byName(screen(), 'Ada · 40', 'button'));
      const back = screen();
      expect([pressed(byName(back, 'Ada · 40', 'button')), pressed(byName(back, 'Ben · 10', 'button'))]).toEqual([true, false]);
      expect(nodes(back).find((node) => node.props.role === 'status')).toBeUndefined();
    });

    it('a member with no date of birth holds the picks back until they are taken off the couch', async () => {
      h.app.members = [ADA, CY];
      db.seed('watchlist_titles', [MOANA]);
      const tree = screen();
      expect(pressed(byName(tree, 'Cy · age needed', 'button'))).toBe(true);
      expect(picks(tree)).toEqual([]);
      expect(status(tree)).toContain('Confirm ages for everyone watching before getting recommendations.');
      expect(status(tree)).toContain(`${t('watchlist.ageNeedsClarificationFor')} Cy${t('watchlist.addOrCorrectEachDateOf')}`);

      await click(byName(tree, 'Cy · age needed', 'button'));
      const without = screen();
      expect(pressed(byName(without, 'Cy', 'button'))).toBe(false);
      expect(nodes(without).find((node) => node.props.role === 'status')).toBeUndefined();
      expect(picks(without)).toEqual(['🏆 Moana (2016)']);
    });

    it('CONTROL-7D4DD3573B40 someone who left the household is shown as unavailable and can be removed from tonight', async () => {
      const gone = { id: 'member-9', display_name: 'Dee', role: 'child', is_active: true, color: null, birthday: '2010-01-01' };
      h.app.members = [ADA, BEN, gone];
      db.seed('watchlist_titles', [MOANA]);
      expect(picks(screen())).toEqual(['🏆 Moana (2016)']);

      h.app.members = [ADA, BEN];
      const tree = screen();
      const chip = byName(tree, t('watchlist.removeUnavailableParticipant', { n: 1 }), 'button');
      expect(chip.props.type).toBe('button');
      expect(pressed(chip)).toBe(true);
      expect(text(chip)).toBe(`${t('watchlist.unavailableParticipant')} 1${t('watchlist.removeFromTonight')}`);
      expect(has(tree, 'Dee')).toBe(false);
      expect(picks(tree)).toEqual([]);
      expect(status(tree)).toContain(t('watchlistModule.someSelectedParticipantsAreNo'));

      await click(chip);

      const after = screen();
      expect(allByName(after, /unavailable participant/i, 'button')).toHaveLength(0);
      expect(nodes(after).find((node) => node.props.role === 'status')).toBeUndefined();
      expect(picks(after)).toEqual(['🏆 Moana (2016)']);
      expect(pressed(byName(after, 'Ada · 40', 'button'))).toBe(true);
      expect(pressed(byName(after, 'Ben · 10', 'button'))).toBe(true);
    });

    it('CONTROL-02AA00743607 a time preset sets how long the family has, and a longer title stops fitting', async () => {
      db.seed('watchlist_titles', [MOANA, EARTH]);
      const tree = screen();
      const presets = [30, 45, 60, 90, 120, 180].map((m) => byName(tree, `${m} min`, 'button'));
      expect(presets.map(pressed)).toEqual([false, false, false, false, true, false]);
      expect(picks(tree)).toEqual(['🏆 Moana (2016)', 'Planet Earth']);
      expect(has(tree, '100 min fits')).toBe(true);

      await click(byName(tree, '60 min', 'button'));
      const hour = screen();
      expect([30, 45, 60, 90, 120, 180].map((m) => pressed(byName(hour, `${m} min`, 'button')))).toEqual([false, false, true, false, false, false]);
      expect(picks(hour)).toEqual(['🏆 Planet Earth']);

      await click(byName(hour, '45 min', 'button'));
      const short = screen();
      expect(pressed(byName(short, '45 min', 'button'))).toBe(true);
      expect(picks(short)).toEqual([]);
      expect(has(short, t('watchlist.nothingFitsClosest', { title: 'Moana', reasons: '100 min, you have 45' }))).toBe(true);
    });

    it('CONTROL-3B5C5EC26CC8 the Service select narrows the picks to one service', async () => {
      db.seed('watchlist_titles', [MOANA, EARTH]);
      const tree = screen();
      const select = byName(tree, t('watchlist.service'), 'select');
      expect(select.props.value).toBe('any');
      expect(optionValues(select)).toEqual(['any', 'netflix', 'disney', 'prime', 'hulu', 'max', 'apple', 'peacock', 'paramount', 'youtube', 'library', 'theater', 'other']);
      expect(picks(tree)).toEqual(['🏆 Moana (2016)', 'Planet Earth']);

      change(select, 'netflix');
      const netflix = screen();
      expect(byName(netflix, t('watchlist.service'), 'select').props.value).toBe('netflix');
      expect(picks(netflix)).toEqual(['🏆 Planet Earth']);

      change(byName(netflix, t('watchlist.service'), 'select'), 'max');
      const max = screen();
      expect(byName(max, t('watchlist.service'), 'select').props.value).toBe('max');
      expect(picks(max)).toEqual([]);
      // The filter is on the picks only: the list below still holds both.
      expect(listed(max)).toEqual(['Moana']);
      expect(counter(max)).toEqual(['1 title']);
    });

    it('CONTROL-C63ABD8A73A4 We watched it on a pick opens the movie-night dialog for that pick', async () => {
      db.seed('watchlist_titles', [MOANA, EARTH]);
      const tree = screen();
      expect(picks(tree)).toEqual(['🏆 Moana (2016)', 'Planet Earth']);

      const second = await open(tree, t('watchlist.weWatchedIt'), 1);
      expect(dialogTitles(second)).toEqual([t('watchlist.weWatchedTitle', { name: 'Planet Earth' })]);

      await click(byName(dialogs(second)[0], t('watchlist.cancel'), 'button'));
      const first = await open(screen(), t('watchlist.weWatchedIt'), 0);
      expect(dialogTitles(first)).toEqual([t('watchlist.weWatchedTitle', { name: 'Moana' })]);
    });
  });

  describe('the list', () => {
    it('CONTROL-A15578934C21 each status tab shows the titles in that status', async () => {
      db.seed('watchlist_titles', [MOANA, ALIEN, EARTH, UP, CATS]);
      const tree = screen();
      const labels = ['Want to watch', 'Watching', 'Watched', 'Skipped', 'All'];
      expect(nodes(tree).filter((node) => node.props.role === 'tab').map((node) => text(node).trim())).toEqual(labels);
      expect(nodes(tree).find((node) => node.props.role === 'tablist')?.props['aria-label']).toBe(t('watchlist.status'));
      expect(labels.map((label) => tab(tree, label).props['aria-selected'])).toEqual([true, false, false, false, false]);
      expect(listed(tree)).toEqual(['Moana', 'Alien']);
      expect(counter(tree)).toEqual(['2 titles']);

      const shown: Record<string, string[]> = {};
      let current: ReactNode = tree;
      for (const label of ['Watching', 'Watched', 'Skipped', 'All', 'Want to watch']) {
        await click(tab(current, label));
        current = screen();
        expect(labels.filter((each) => tab(current, each).props['aria-selected'] === true)).toEqual([label]);
        shown[label] = listed(current);
      }
      expect(shown).toEqual({
        Watching: ['Planet Earth'], Watched: ['Up'], Skipped: ['Cats'],
        All: ['Moana', 'Alien', 'Planet Earth', 'Up', 'Cats'], 'Want to watch': ['Moana', 'Alien'],
      });
      await click(tab(current, 'Watched'));
      expect(counter(screen())).toEqual(['1 title']);
    });

    it('CONTROL-7047AEBE024C the Kind select narrows the list to one kind', async () => {
      db.seed('watchlist_titles', [MOANA, ALIEN, EARTH, UP, CATS]);
      await click(tab(screen(), 'All'));
      const tree = screen();
      const select = byName(tree, t('watchlist.kind'), 'select');
      expect(select.props.value).toBe('all');
      expect(optionValues(select)).toEqual(['all', 'movie', 'show', 'documentary', 'kids', 'special']);

      change(select, 'kids');
      const kids = screen();
      expect(byName(kids, t('watchlist.kind'), 'select').props.value).toBe('kids');
      expect(listed(kids)).toEqual(['Moana', 'Up']);
      expect(counter(kids)).toEqual(['2 titles']);

      change(byName(kids, t('watchlist.kind'), 'select'), 'documentary');
      expect(listed(screen())).toEqual(['Planet Earth']);

      // With the status tab as well: a kids title that is already watched.
      change(byName(screen(), t('watchlist.kind'), 'select'), 'kids');
      await click(tab(screen(), 'Watched'));
      expect(listed(screen())).toEqual(['Up']);
    });

    it('CONTROL-95A6F9937AB8 Love it casts the reader’s vote on that title, shows it, and takes it back on a second press', async () => {
      db.seed('watchlist_titles', [MOANA, ALIEN]);
      db.seed('watchlist_votes', [{ id: 'vote-ben', title_id: 'title-alien', member_id: 'member-2', vote: 'love' }]);
      const tree = screen();
      const love = byName(row(tree, 'Alien'), t('watchlist.loveIt'), 'button');
      expect(pressed(love)).toBe(false);
      expect(text(love)).toBe('1');

      await click(love);

      expect(db.table('watchlist_votes').filter((v) => v.member_id === 'member-1')).toEqual([
        expect.objectContaining({ family_id: FAMILY, title_id: 'title-alien', member_id: 'member-1', vote: 'love', created_by: 'user-1' }),
      ]);
      expect(h.refreshes).toEqual(['watchlist_votes']);
      const voted = screen();
      expect(pressed(byName(row(voted, 'Alien'), t('watchlist.loveIt'), 'button'))).toBe(true);
      expect(text(byName(row(voted, 'Alien'), t('watchlist.loveIt'), 'button'))).toBe('2');
      expect(pressed(byName(row(voted, 'Moana'), t('watchlist.loveIt'), 'button'))).toBe(false);
      expect(text(byName(row(voted, 'Moana'), t('watchlist.loveIt'), 'button'))).toBe('');

      // The same vote again takes it back; Ben's stays.
      await click(byName(row(voted, 'Alien'), t('watchlist.loveIt'), 'button'));
      expect(db.table('watchlist_votes').map((v) => v.id)).toEqual(['vote-ben']);
      const cleared = screen();
      expect(pressed(byName(row(cleared, 'Alien'), t('watchlist.loveIt'), 'button'))).toBe(false);
      expect(text(byName(row(cleared, 'Alien'), t('watchlist.loveIt'), 'button'))).toBe('1');
      expect(h.toasts.error).toEqual([]);
    });

    it('a reader who is not a member of the family is told to join before voting, and nothing is written', async () => {
      h.app.selfMember = null;
      db.seed('watchlist_titles', [MOANA]);
      await click(byName(row(screen(), 'Moana'), t('watchlist.loveIt'), 'button'));
      expect(h.toasts.error).toEqual([t('watchlistModule.joinTheFamilyToVote')]);
      expect(writes('watchlist_votes')).toHaveLength(0);
      expect(db.table('watchlist_votes')).toEqual([]);
    });

    it('CONTROL-F1DB8E25FCBD Thumbs up changes the reader’s earlier vote to up, and a failed change is reported', async () => {
      db.seed('watchlist_titles', [MOANA, ALIEN]);
      db.seed('watchlist_votes', [{ id: 'vote-ada', title_id: 'title-alien', member_id: 'member-1', vote: 'love' }]);
      const tree = screen();
      const up = byName(row(tree, 'Alien'), t('watchlist.thumbsUp'), 'button');
      expect(pressed(up)).toBe(false);
      expect(pressed(byName(row(tree, 'Alien'), t('watchlist.loveIt'), 'button'))).toBe(true);

      await click(up);

      expect(db.table('watchlist_votes')).toEqual([expect.objectContaining({ id: 'vote-ada', title_id: 'title-alien', member_id: 'member-1', vote: 'up' })]);
      const voted = screen();
      expect(pressed(byName(row(voted, 'Alien'), t('watchlist.thumbsUp'), 'button'))).toBe(true);
      expect(text(byName(row(voted, 'Alien'), t('watchlist.thumbsUp'), 'button'))).toBe('1');
      expect(pressed(byName(row(voted, 'Alien'), t('watchlist.loveIt'), 'button'))).toBe(false);
      expect(pressed(byName(row(voted, 'Moana'), t('watchlist.thumbsUp'), 'button'))).toBe(false);

      // A first vote on the other title is its own row.
      await click(byName(row(voted, 'Moana'), t('watchlist.thumbsUp'), 'button'));
      expect(db.table('watchlist_votes').map((v) => [v.title_id, v.vote])).toEqual([['title-alien', 'up'], ['title-moana', 'up']]);

      faultOn = failing('watchlist_votes', 'update');
      await click(byName(row(screen(), 'Alien'), t('watchlist.loveIt'), 'button'));
      expect(h.toasts.error).toEqual([failed]);
      expect(db.table('watchlist_votes').find((v) => v.id === 'vote-ada')?.vote).toBe('up');
      expect(pressed(byName(row(screen(), 'Alien'), t('watchlist.thumbsUp'), 'button'))).toBe(true);
    });

    it('CONTROL-E25072E4F300 Thumbs down votes a title down, replaces a vote the screen had not seen yet, and reports a refused change', async () => {
      db.seed('watchlist_titles', [MOANA, ALIEN]);
      const tree = screen();
      // The reader already voted from another device; this screen has not heard.
      db.seed('watchlist_votes', [{ id: 'vote-ada', family_id: FAMILY, title_id: 'title-alien', member_id: 'member-1', vote: 'love' }]);
      const down = byName(row(tree, 'Alien'), t('watchlist.thumbsDown'), 'button');
      expect(pressed(down)).toBe(false);

      await click(down);

      expect(db.table('watchlist_votes')).toHaveLength(1);
      expect(db.table('watchlist_votes')[0]).toMatchObject({ title_id: 'title-alien', member_id: 'member-1', vote: 'down' });
      expect(h.toasts.error).toEqual([]);
      const voted = screen();
      expect(pressed(byName(row(voted, 'Alien'), t('watchlist.thumbsDown'), 'button'))).toBe(true);
      expect(text(byName(row(voted, 'Alien'), t('watchlist.thumbsDown'), 'button'))).toBe('1');
      expect(pressed(byName(row(voted, 'Alien'), t('watchlist.loveIt'), 'button'))).toBe(false);
      expect(pressed(byName(row(voted, 'Moana'), t('watchlist.thumbsDown'), 'button'))).toBe(false);
      // Down on a pick says so in Tonight.
      await click(byName(voted, 'Ben · 10', 'button'));
      expect(has(screen(), '1 would rather not')).toBe(true);

      // The vote is gone underneath (or the write is refused): not "done".
      const stale = screen();
      db.replace('watchlist_votes', []);
      await click(byName(row(stale, 'Alien'), t('watchlist.thumbsUp'), 'button'));
      expect(h.toasts.error).toEqual([notSaved]);
      expect(pressed(byName(row(screen(), 'Alien'), t('watchlist.thumbsUp'), 'button'))).toBe(false);
    });

    it('CONTROL-C772C8E46689 the check on a row opens the movie-night dialog for that title, and a watched title has none', async () => {
      db.seed('watchlist_titles', [MOANA, ALIEN, UP]);
      await click(tab(screen(), 'All'));
      const tree = screen();
      expect(allByName(tree, /^Mark .* watched$/, 'button').map((node) => node.props['aria-label'])).toEqual([
        t('itemAction.markWatched', { name: 'Moana' }), t('itemAction.markWatched', { name: 'Alien' }),
      ]);

      const opened = await open(tree, t('itemAction.markWatched', { name: 'Alien' }));
      expect(dialogTitles(opened)).toEqual([t('watchlist.weWatchedTitle', { name: 'Alien' })]);
      expect(writes('watchlist_titles')).toHaveLength(0);
    });

    it('CONTROL-27BB5005023E the TV button starts a wanted title, says so, and reports a failed or refused start', async () => {
      db.seed('watchlist_titles', [MOANA, ALIEN, EARTH]);
      await click(tab(screen(), 'All'));
      const tree = screen();
      // Only a title still on "want" can be started.
      expect(allByName(tree, /^Start /, 'button').map((node) => node.props['aria-label'])).toEqual(['Start Moana', 'Start Alien']);

      await click(byName(tree, t('itemAction.start', { name: 'Alien' }), 'button'));

      expect(titleRow('title-alien')?.status).toBe('watching');
      expect(titleRow('title-moana')?.status).toBe('want');
      expect(h.toasts.success).toEqual(['Alien: Watching']);
      expect(h.refreshes).toEqual(['watchlist_titles']);
      const started = screen();
      expect(allByName(started, /^Start /, 'button').map((node) => node.props['aria-label'])).toEqual(['Start Moana']);
      await click(tab(started, 'Watching'));
      expect(listed(screen())).toEqual(['Alien', 'Planet Earth']);

      faultOn = failing('watchlist_titles', 'update');
      await click(tab(screen(), 'All'));
      await click(byName(screen(), t('itemAction.start', { name: 'Moana' }), 'button'));
      expect(h.toasts.error).toEqual([failed]);
      expect(titleRow('title-moana')?.status).toBe('want');
      faultOn = null;

      const stale = screen();
      db.replace('watchlist_titles', []);
      await click(byName(stale, t('itemAction.start', { name: 'Moana' }), 'button'));
      expect(h.toasts.error).toEqual([failed, notSaved]);
      expect(h.toasts.success).toEqual(['Alien: Watching']);
    });

    it('CONTROL-A0DE8C261ACB the pencil opens the edit dialog filled with that title', async () => {
      db.seed('watchlist_titles', [MOANA, ALIEN]);
      const tree = await open(screen(), t('itemAction.edit', { name: 'Alien' }));
      expect(dialogTitles(tree)).toEqual(['Edit · Alien']);
      const shown = (label: string) => field(tree, label).props.defaultValue;
      expect(shown(t('watchlist.title'))).toBe('Alien');
      expect(shown(t('watchlist.kind'))).toBe('movie');
      expect(shown(t('watchlist.year'))).toBe(1979);
      expect(shown(t('watchlist.runtimeMin'))).toBe(117);
      expect(field(tree, t('watchlist.ageRating')).props.value).toBe('R');
      // R means 17; this title was set to 15 by hand, so the override shows.
      expect(shown(t('watchlist.minAgeOverride'))).toBe(15);
      expect(field(tree, t('watchlist.minAgeOverride')).props.placeholder).toBe('17');
      expect(shown(t('watchlist.priority'))).toBe(1);
      expect(shown(t('watchlist.where'))).toBe('hulu');
      expect(shown(t('watchlist.status'))).toBe('want');
      expect(shown(t('watchlist.genres'))).toBe('horror, sci-fi');
      expect(shown(t('watchlist.link'))).toBe('https://example.com/alien');
      expect(shown(t('watchlist.notes'))).toBe('Not for Ben');
      expect(byName(form(tree), 'Save changes', 'button').props.type).toBe('submit');

      await click(byName(form(tree), t('watchlist.cancel'), 'button'));
      const other = await open(screen(), t('itemAction.edit', { name: 'Moana' }));
      expect(dialogTitles(other)).toEqual(['Edit · Moana']);
      expect(field(other, t('watchlist.title')).props.defaultValue).toBe('Moana');
      // PG means 8 and the title says 8: no override to show.
      expect(field(other, t('watchlist.minAgeOverride')).props.defaultValue).toBe('');
    });

    it('CONTROL-EE165261C462 the bin removes that title once confirmed, and reports a failed or refused removal', async () => {
      db.seed('watchlist_titles', [MOANA, ALIEN]);
      const tree = screen();
      expect(row(tree, 'Alien')).toBeTruthy();
      expect(has(row(tree, 'Alien'), 'added by Ben')).toBe(true);

      h.confirmAnswer = false;
      await click(byName(tree, t('itemAction.remove', { name: 'Alien' }), 'button'));
      expect(db.table('watchlist_titles').map((r) => r.id)).toEqual(['title-moana', 'title-alien']);
      expect(writes('watchlist_titles')).toHaveLength(0);

      h.confirmAnswer = true;
      faultOn = failing('watchlist_titles', 'delete');
      await click(byName(screen(), t('itemAction.remove', { name: 'Alien' }), 'button'));
      expect(h.toasts.error).toEqual([failed]);
      expect(listed(screen())).toEqual(['Moana', 'Alien']);
      faultOn = null;

      await click(byName(screen(), t('itemAction.remove', { name: 'Alien' }), 'button'));
      expect(db.table('watchlist_titles').map((r) => r.id)).toEqual(['title-moana']);
      expect(h.toasts.success).toEqual([t('watchlistModule.titleRemoved')]);
      expect(listed(screen())).toEqual(['Moana']);

      // Gone underneath (or refused by the database): not reported as removed.
      const stale = screen();
      db.replace('watchlist_titles', []);
      await click(byName(stale, t('itemAction.remove', { name: 'Moana' }), 'button'));
      expect(h.toasts.error).toEqual([failed, notSaved]);
      expect(h.toasts.success).toEqual([t('watchlistModule.titleRemoved')]);
    });
  });

  describe('recent movie nights', () => {
    const NIGHTS = [
      { id: 'night-1', title_id: 'title-up', title_name: 'Up', watched_on: '2026-10-03', member_ids: ['member-1', 'member-2'], rating: 5 },
      { id: 'night-2', title_id: null, title_name: 'Coco', watched_on: '2026-09-27', member_ids: [], rating: null },
    ];
    const nights = (tree: ReactNode) => nodes(tree)
      .filter((node) => node.type === 'li' && allByName(node, t('watchlist.deleteSession'), 'button').length === 1)
      .map((node) => text(node));

    it('CONTROL-D4F39F5B24A8 the bin on a movie night deletes that night once confirmed and takes it off the screen', async () => {
      db.seed('watchlist_titles', [UP]);
      db.seed('watch_sessions', NIGHTS);
      const tree = screen();
      expect(nights(tree)).toEqual(['Oct 3Up · Ada, Ben★★★★★', 'Sep 27Coco · family']);
      expect(has(tree, '1 watched this month · avg rating 5/5')).toBe(true);

      h.confirmAnswer = false;
      await click(allByName(tree, t('watchlist.deleteSession'), 'button')[1]);
      expect(db.table('watch_sessions')).toHaveLength(2);
      expect(writes('watch_sessions')).toHaveLength(0);

      h.confirmAnswer = true;
      faultOn = failing('watch_sessions', 'delete');
      await click(allByName(screen(), t('watchlist.deleteSession'), 'button')[1]);
      expect(h.toasts.error).toEqual([failed]);
      expect(nights(screen())).toHaveLength(2);
      faultOn = null;

      await click(allByName(screen(), t('watchlist.deleteSession'), 'button')[1]);
      expect(db.table('watch_sessions').map((r) => r.id)).toEqual(['night-1']);
      // No realtime event names a DELETE here: the row leaves the screen at once.
      expect(h.refreshes).toEqual([]);
      expect(nights(screen())).toEqual(['Oct 3Up · Ada, Ben★★★★★']);

      const stale = screen();
      db.replace('watch_sessions', []);
      await click(allByName(stale, t('watchlist.deleteSession'), 'button')[0]);
      expect(h.toasts.error).toEqual([failed, notSaved]);
      expect(nights(screen())).toHaveLength(1);
    });

    it('with no movie night logged, the section says what logging one does', () => {
      expect(has(screen(), t('watchlist.logWhatYouWatchedAndWho'))).toBe(true);
    });
  });

  describe('the title dialog', () => {
    const openAdd = async () => {
      db.seed('watchlist_titles', [MOANA]);
      return open(screen(), t('watchlist.addTitle'));
    };
    const added = () => db.table('watchlist_titles').filter((r) => r.id !== 'title-moana');

    it('CONTROL-4D4DBD5BF36F a saved new title closes the dialog, says so, and joins the list', async () => {
      const tree = await openAdd();
      await submit(form(tree), { title: 'Coco' });

      expect(added()).toEqual([expect.objectContaining({ family_id: FAMILY, created_by: 'user-1', added_by: 'member-1', title: 'Coco' })]);
      expect(h.toasts.success).toEqual(['Added to the watchlist']);
      expect(h.toasts.error).toEqual([]);
      expect(dialogs(screen())).toHaveLength(0);
      deliver(h, 'watchlist_titles');
      const after = screen();
      expect(listed(after)).toEqual(['Moana', 'Coco']);
      expect(has(row(after, 'Coco'), 'added by Ada')).toBe(true);
    });

    it('a saved edit changes that title only, keeps what was not touched, closes and says so', async () => {
      db.seed('watchlist_titles', [MOANA, ALIEN]);
      const tree = await open(screen(), t('itemAction.edit', { name: 'Alien' }));
      const input = field(tree, t('watchlist.title'));
      expect(name(input)).toBe('title');

      await submit(form(tree), { [name(input)]: 'Aliens' });

      expect(titleRow('title-alien')).toMatchObject({
        title: 'Aliens', kind: 'movie', year: 1979, genres: ['horror', 'sci-fi'], age_rating: 'R', min_age: 15, runtime_min: 117,
        service: 'hulu', status: 'want', priority: 1, external_url: 'https://example.com/alien', notes: 'Not for Ben',
        family_id: FAMILY, added_by: 'member-2',
      });
      expect(titleRow('title-moana')).toMatchObject({ title: 'Moana', year: 2016 });
      expect(db.table('watchlist_titles')).toHaveLength(2);
      expect(h.toasts.success).toEqual(['Title updated']);
      expect(dialogs(screen())).toHaveLength(0);
      deliver(h, 'watchlist_titles');
      expect(listed(screen())).toEqual(['Moana', 'Aliens']);
    });

    it('a failed or refused save is reported and leaves the dialog open and usable', async () => {
      db.seed('watchlist_titles', [MOANA, ALIEN]);
      const tree = await open(screen(), t('itemAction.edit', { name: 'Alien' }));
      faultOn = failing('watchlist_titles', 'update');
      await submit(form(tree), { title: 'Aliens' });
      expect(h.toasts.error).toEqual([failed]);
      expect(titleRow('title-alien')?.title).toBe('Alien');
      faultOn = null;

      db.replace('watchlist_titles', []);
      await submit(form(screen()), { title: 'Aliens' });
      expect(h.toasts.error).toEqual([failed, notSaved]);
      expect(h.toasts.success).toEqual([]);
      const after = screen();
      expect(dialogTitles(after)).toEqual(['Edit · Alien']);
      expect(byName(form(after), 'Save changes', 'button').props.disabled).toBe(false);
    });

    it('a failed add is reported and leaves the dialog open', async () => {
      const tree = await openAdd();
      faultOn = failing('watchlist_titles', 'insert');
      await submit(form(tree), { title: 'Coco' });
      expect(h.toasts.error).toEqual([failed]);
      expect(h.toasts.success).toEqual([]);
      expect(added()).toEqual([]);
      const after = screen();
      expect(dialogTitles(after)).toEqual(['Add to the watchlist']);
      expect(byName(form(after), 'Add title', 'button').props.disabled).toBe(false);
    });

    it('CONTROL-6EB1C140422D the dialog is named for what it does and its own close dismisses it without writing', async () => {
      const tree = await openAdd();
      const dialog = dialogs(tree)[0];
      expect(dialog.props['aria-label']).toBe('Add to the watchlist');

      (dialog.props.onClose as () => void)();

      expect(dialogs(screen())).toHaveLength(0);
      expect(writes('watchlist_titles')).toHaveLength(0);

      // And the edit dialog's, which is named for its title.
      const editing = await open(screen(), t('itemAction.edit', { name: 'Moana' }));
      expect(dialogs(editing)[0].props['aria-label']).toBe('Edit · Moana');
      (dialogs(editing)[0].props.onClose as () => void)();
      expect(dialogs(screen())).toHaveLength(0);
      // Reopened for a new title, nothing of the edit is left in it.
      const again = await open(screen(), t('watchlist.addTitle'));
      expect(dialogTitles(again)).toEqual(['Add to the watchlist']);
      expect(field(again, t('watchlist.title')).props.defaultValue).toBe('');
    });

    it('CONTROL-7D882116552C submitting the form without a title is refused before anything is written', async () => {
      const tree = await openAdd();
      const input = field(tree, t('watchlist.title'));
      expect(name(input)).toBe('title');

      await submit(form(tree), { [name(input)]: '   ' });

      expect(h.toasts.error).toEqual([t('watchlistModule.titleIsRequired')]);
      expect(writes('watchlist_titles')).toHaveLength(0);
      expect(added()).toEqual([]);
      const after = screen();
      expect(dialogTitles(after)).toEqual(['Add to the watchlist']);
      expect(byName(form(after), 'Add title', 'button').props.disabled).toBe(false);

      // The same form, with a title, saves with the defaults the dialog shows.
      await submit(form(after), { [name(input)]: 'Coco' });
      expect(added()).toEqual([expect.objectContaining({
        title: 'Coco', kind: 'movie', year: null, genres: [], age_rating: 'PG', min_age: 8, runtime_min: null,
        service: 'netflix', status: 'want', priority: 2, external_url: null, notes: null,
      })]);
    });

    it('CONTROL-1FA6A5E232CE the Title field names the title, trimmed', async () => {
      const tree = await openAdd();
      const input = field(tree, t('watchlist.title'));
      expect(name(input)).toBe('title');
      expect(input.props.defaultValue).toBe('');
      expect(input.props.placeholder).toBe(t('watchlist.theGreatGardenRace'));

      await submit(form(tree), { [name(input)]: '  The Iron Giant ' });

      expect(added().map((r) => r.title)).toEqual(['The Iron Giant']);
      deliver(h, 'watchlist_titles');
      expect(listed(screen())).toEqual(['Moana', 'The Iron Giant']);
    });

    it('CONTROL-22E390953AFB the Kind select saves the kind chosen', async () => {
      const tree = await openAdd();
      const select = field(tree, t('watchlist.kind'));
      expect(name(select)).toBe('kind');
      expect(select.props.defaultValue).toBe('movie');
      expect(optionValues(select)).toEqual(['movie', 'show', 'documentary', 'kids', 'special']);

      await submit(form(tree), { title: 'Cosmos', [name(select)]: 'documentary' });

      expect(added().map((r) => r.kind)).toEqual(['documentary']);
      deliver(h, 'watchlist_titles');
      change(byName(screen(), t('watchlist.kind'), 'select'), 'documentary');
      expect(listed(screen())).toEqual(['Cosmos']);
    });

    it('CONTROL-1D6281DFB563 the Year field saves the year as a number and shows it beside the title', async () => {
      const tree = await openAdd();
      const input = field(tree, t('watchlist.year'));
      expect(name(input)).toBe('year');
      expect(input.props).toMatchObject({ type: 'number', min: 1900, max: 2100, defaultValue: '' });

      await submit(form(tree), { title: 'Coco', [name(input)]: '2017' });

      expect(added().map((r) => r.year)).toEqual([2017]);
      deliver(h, 'watchlist_titles');
      expect(text(nodes(row(screen(), 'Coco')).find((node) => node.type === 'p'))).toBe('Coco (2017)');
    });

    it('CONTROL-A5F1E406CC3A the Runtime field saves the minutes as a number and shows them on the row', async () => {
      const tree = await openAdd();
      const input = field(tree, t('watchlist.runtimeMin'));
      expect(name(input)).toBe('runtime_min');
      expect(input.props).toMatchObject({ type: 'number', min: 1, max: 1440, defaultValue: '' });

      await submit(form(tree), { title: 'Coco', [name(input)]: '105' });

      expect(added().map((r) => r.runtime_min)).toEqual([105]);
      deliver(h, 'watchlist_titles');
      expect(has(row(screen(), 'Coco'), '105 min')).toBe(true);
    });

    it('CONTROL-D7CBEBDE20B5 the Age rating select saves the rating chosen and sets the minimum age from it', async () => {
      const tree = await openAdd();
      const select = field(tree, t('watchlist.ageRating'));
      expect(name(select)).toBe('age_rating');
      expect(select.props.value).toBe('PG');
      expect(optionValues(select)).toEqual(['G', 'TV-Y', 'TV-G', 'TV-Y7', 'PG', 'TV-PG', 'PG-13', 'TV-14', 'R', 'TV-MA', 'NR']);
      expect(field(tree, t('watchlist.minAgeOverride')).props.placeholder).toBe('8');

      change(select, 'TV-14');
      const chosen = screen();
      expect(field(chosen, t('watchlist.ageRating')).props.value).toBe('TV-14');
      expect(field(chosen, t('watchlist.minAgeOverride')).props.placeholder).toBe('14');

      await submit(form(chosen), { title: 'Stranger Things' });

      expect(added()).toEqual([expect.objectContaining({ title: 'Stranger Things', age_rating: 'TV-14', min_age: 14 })]);
      deliver(h, 'watchlist_titles');
      const after = screen();
      expect(has(row(after, 'Stranger Things'), 'TV-14')).toBe(true);
      // Ben is 10: a 14+ title is not a pick while he is watching.
      expect(picks(after)).toEqual(['🏆 Moana (2016)']);
    });

    it('CONTROL-EA241F4A5D23 the Min age override replaces the age the rating would give', async () => {
      const tree = await openAdd();
      const input = field(tree, t('watchlist.minAgeOverride'));
      expect(name(input)).toBe('min_age');
      expect(input.props).toMatchObject({ type: 'number', min: 0, max: 21, defaultValue: '' });

      await submit(form(tree), { title: 'Jaws', [name(input)]: '12' });

      expect(added()).toEqual([expect.objectContaining({ title: 'Jaws', age_rating: 'PG', min_age: 12 })]);
      deliver(h, 'watchlist_titles');
      // 12 is above Ben's 10 where PG's own 8 would not be.
      expect(picks(screen())).toEqual(['🏆 Moana (2016)']);
      // Reopened, the override is shown because it differs from the rating's age.
      const editing = await open(screen(), t('itemAction.edit', { name: 'Jaws' }));
      expect(field(editing, t('watchlist.minAgeOverride')).props.defaultValue).toBe(12);
    });

    it('CONTROL-1362655D1E4F the Priority select saves the priority chosen, and a must-watch leads the picks', async () => {
      const tree = await openAdd();
      const select = field(tree, t('watchlist.priority'));
      expect(name(select)).toBe('priority');
      expect(select.props.defaultValue).toBe(2);
      expect(optionValues(select)).toEqual([1, 2, 3]);
      expect(nodes(select.props.children as ReactNode).filter((node) => node.type === 'option').map((node) => text(node)))
        .toEqual([t('watchlist.1MustWatch'), t('watchlist.2Normal'), t('watchlist.3Someday')]);

      await submit(form(tree), { title: 'Coco', [name(select)]: '1' });

      expect(added().map((r) => r.priority)).toEqual([1]);
      deliver(h, 'watchlist_titles');
      const after = screen();
      expect(picks(after)).toEqual(['🏆 Coco', 'Moana (2016)']);
      expect(has(after, 'top priority')).toBe(true);
    });

    it('CONTROL-66B59F4A9796 the Where select saves the service chosen', async () => {
      const tree = await openAdd();
      const select = field(tree, t('watchlist.where'));
      expect(name(select)).toBe('service');
      expect(select.props.defaultValue).toBe('netflix');
      expect(optionValues(select)).toEqual(['netflix', 'disney', 'prime', 'hulu', 'max', 'apple', 'peacock', 'paramount', 'youtube', 'library', 'theater', 'other']);

      await submit(form(tree), { title: 'Coco', [name(select)]: 'library' });

      expect(added().map((r) => r.service)).toEqual(['library']);
      deliver(h, 'watchlist_titles');
      expect(has(row(screen(), 'Coco'), 'Library / owned')).toBe(true);
    });

    it('CONTROL-9CA42FFB5306 the Status select saves the status chosen, and the title is filed under that tab', async () => {
      const tree = await openAdd();
      const select = field(tree, t('watchlist.status'));
      expect(name(select)).toBe('status');
      expect(select.props.defaultValue).toBe('want');
      expect(optionValues(select)).toEqual(['want', 'watching', 'watched', 'skipped']);

      await submit(form(tree), { title: 'Coco', [name(select)]: 'skipped' });

      expect(added().map((r) => r.status)).toEqual(['skipped']);
      deliver(h, 'watchlist_titles');
      const after = screen();
      expect(listed(after)).toEqual(['Moana']);
      await click(tab(after, 'Skipped'));
      expect(listed(screen())).toEqual(['Coco']);
    });

    it('CONTROL-6E7A11285A35 the Genres field saves a tidy lower-case list from what was typed', async () => {
      const tree = await openAdd();
      const input = field(tree, t('watchlist.genres'));
      expect(name(input)).toBe('genres');
      expect(input.props.defaultValue).toBe('');
      expect(input.props.placeholder).toBe(t('watchlist.familyAdventure'));

      await submit(form(tree), { title: 'Coco', [name(input)]: ' Family, MUSIC ,, adventure ' });

      expect(added().map((r) => r.genres)).toEqual([['family', 'music', 'adventure']]);
      deliver(h, 'watchlist_titles');
      expect(has(row(screen(), 'Coco'), 'family, music, adventure')).toBe(true);
    });

    it('CONTROL-BC5E4E81D01F the Link field saves the address, trimmed, and shows it again on edit', async () => {
      const tree = await openAdd();
      const input = field(tree, t('watchlist.link'));
      expect(name(input)).toBe('external_url');
      expect(input.props).toMatchObject({ type: 'url', defaultValue: '' });

      await submit(form(tree), { title: 'Coco', [name(input)]: '  https://example.com/coco ' });

      expect(added().map((r) => r.external_url)).toEqual(['https://example.com/coco']);
      deliver(h, 'watchlist_titles');
      const editing = await open(screen(), t('itemAction.edit', { name: 'Coco' }));
      expect(field(editing, t('watchlist.link')).props.defaultValue).toBe('https://example.com/coco');
    });

    it('CONTROL-1C616071D115 the Notes field saves the note, trimmed, and shows it again on edit', async () => {
      const tree = await openAdd();
      const area = field(tree, t('watchlist.notes'));
      expect(area.type).toBe('textarea');
      expect(name(area)).toBe('notes');
      expect(area.props.defaultValue).toBe('');

      await submit(form(tree), { title: 'Coco', [name(area)]: '  Bring tissues \n' });

      expect(added().map((r) => r.notes)).toEqual(['Bring tissues']);
      deliver(h, 'watchlist_titles');
      const editing = await open(screen(), t('itemAction.edit', { name: 'Coco' }));
      expect(field(editing, t('watchlist.notes')).props.defaultValue).toBe('Bring tissues');
    });

    it('CONTROL-89208CCC0E7F Cancel closes the title dialog without writing', async () => {
      const tree = await openAdd();
      const cancel = byName(form(tree), t('watchlist.cancel'), 'button');
      expect(cancel.props.type).toBe('button');

      await click(cancel);

      expect(dialogs(screen())).toHaveLength(0);
      expect(writes('watchlist_titles')).toHaveLength(0);
      expect(h.toasts).toEqual({ success: [], error: [] });
    });

    it('CONTROL-C38B27A4DCF8 Add title is the form’s submit button, busy while the title is being saved', async () => {
      const tree = await openAdd();
      const save = byName(form(tree), 'Add title', 'button');
      expect(save.props.type).toBe('submit');
      expect(save.props).toMatchObject({ disabled: false, 'data-loading': false });
      expect(allByName(form(tree), /./, 'button').filter((node) => node.props.type === 'submit')).toEqual([save]);

      let during: ReactNode = null;
      faultOn = (table, calls) => {
        if (table === 'watchlist_titles' && calls.some((c) => c.method === 'insert')) during = screen();
        return null;
      };
      await submit(form(tree), { title: 'Coco' });

      expect(byName(form(during), 'Add title', 'button').props).toMatchObject({ type: 'submit', disabled: true, 'data-loading': true });
      expect(added().map((r) => r.title)).toEqual(['Coco']);
      expect(dialogs(screen())).toHaveLength(0);
    });
  });

  describe('the movie-night dialog', () => {
    const NIGHT = t('watchlist.weWatchedTitle', { name: 'Moana' });
    const openNight = async () => {
      db.seed('watchlist_titles', [MOANA, EARTH]);
      return open(screen(), t('itemAction.markWatched', { name: 'Moana' }));
    };
    const nights = () => db.table('watch_sessions');
    const who = (tree: ReactNode, member: string) => byName(form(tree), member, 'button');

    it('CONTROL-F6EF2A337A37 a logged movie night is saved, marks the title watched, closes, says so, and shows under recent nights', async () => {
      const tree = await openNight();
      expect(dialogTitles(tree)).toEqual([NIGHT]);

      await submit(form(tree));

      expect(nights()).toEqual([expect.objectContaining({
        family_id: FAMILY, created_by: 'user-1', title_id: 'title-moana', title_name: 'Moana', watched_on: '2026-10-10',
        member_ids: ['member-1', 'member-2'], rating: 4, minutes: 100, notes: null,
      })]);
      expect(titleRow('title-moana')?.status).toBe('watched');
      expect(titleRow('title-earth')?.status).toBe('watching');
      expect(h.toasts.success).toEqual([t('watchlistModule.movieNightLogged')]);
      expect(h.toasts.error).toEqual([]);
      expect(dialogs(screen())).toHaveLength(0);

      deliver(h, 'watchlist_titles', 'watch_sessions');
      const after = screen();
      expect(has(after, 'Oct 10')).toBe(true);
      expect(has(after, 'Moana · Ada, Ben')).toBe(true);
      expect(has(after, '★★★★')).toBe(true);
      expect(has(after, '1 watched this month · avg rating 4/5')).toBe(true);
      expect(listed(after)).toEqual([]);
      expect(picks(after)).toEqual(['🏆 Planet Earth']);
      await click(tab(after, 'Watched'));
      expect(listed(screen())).toEqual(['Moana']);
    });

    it('a movie night that could not be saved is reported, changes nothing, and leaves the dialog open', async () => {
      const tree = await openNight();
      faultOn = failing('watch_sessions', 'insert');
      await submit(form(tree));
      expect(h.toasts.error).toEqual([failed]);
      expect(h.toasts.success).toEqual([]);
      expect(nights()).toEqual([]);
      expect(titleRow('title-moana')?.status).toBe('want');
      const after = screen();
      expect(dialogTitles(after)).toEqual([NIGHT]);
      expect(byName(form(after), t('watchlist.logMovieNight'), 'button').props.disabled).toBe(false);
    });

    it.each([
      ['fails', () => { faultOn = failing('watchlist_titles', 'update'); }],
      ['is refused without an error', () => { db.table('watchlist_titles').splice(0); }],
    ])('a night whose title update %s is not logged, says so, and a retry logs it once', async (_, breakTitle) => {
      const tree = await openNight();
      const seeded = [...db.table('watchlist_titles')];
      breakTitle();

      await submit(form(tree));
      await submit(form(screen()));

      // Two failed tries: two errors, no night, dialog still open and usable.
      expect(h.toasts.error).toEqual(faultOn ? [failed, failed] : [notSaved, notSaved]);
      expect(h.toasts.success).toEqual([]);
      expect(nights()).toEqual([]);
      expect(writes('watch_sessions')).toHaveLength(0);
      const open2 = screen();
      expect(dialogTitles(open2)).toEqual([NIGHT]);
      expect(byName(form(open2), t('watchlist.logMovieNight'), 'button').props.disabled).toBe(false);
      deliver(h, 'watch_sessions');
      expect(has(screen(), t('watchlist.logWhatYouWatchedAndWho'))).toBe(true);

      // Once the title can be written again the retry logs exactly one night.
      faultOn = null;
      if (!db.table('watchlist_titles').length) db.table('watchlist_titles').push(...seeded);
      await submit(form(screen()));

      expect(nights()).toHaveLength(1);
      expect(titleRow('title-moana')?.status).toBe('watched');
      expect(h.toasts.success).toEqual([t('watchlistModule.movieNightLogged')]);
      expect(dialogs(screen())).toHaveLength(0);
      deliver(h, 'watch_sessions', 'watchlist_titles');
      expect(has(screen(), '1 watched this month')).toBe(true);
    });

    it('a night that could not be logged puts the title back where it was', async () => {
      db.seed('watchlist_titles', [MOANA, EARTH]);
      await click(tab(screen(), 'Watching'));
      const tree = await open(screen(), t('itemAction.markWatched', { name: 'Planet Earth' }));
      faultOn = failing('watch_sessions', 'insert');

      await submit(form(tree));

      expect(h.toasts.error).toEqual([failed]);
      expect(nights()).toEqual([]);
      expect(titleRow('title-earth')?.status).toBe('watching');
    });

    it('someone who left the household is not saved into the night, and the screen names only who is left', async () => {
      const gone = { id: 'member-9', display_name: 'Dee', role: 'child', is_active: true, color: null, birthday: '2010-01-01' };
      h.app.members = [ADA, BEN, gone];
      db.seed('watchlist_titles', [MOANA]);
      screen();
      h.app.members = [ADA, BEN];
      const couch = screen();
      // Still on tonight's couch as an unavailable participant.
      expect(allByName(couch, t('watchlist.removeUnavailableParticipant', { n: 1 }), 'button')).toHaveLength(1);

      const tree = await open(couch, t('itemAction.markWatched', { name: 'Moana' }));
      expect(allByName(form(tree), /./, 'button').filter((node) => node.props['aria-pressed'] !== undefined).map((node) => text(node))).toEqual(['Ada', 'Ben']);

      await submit(form(tree));

      expect(nights().map((r) => r.member_ids)).toEqual([['member-1', 'member-2']]);
      deliver(h, 'watch_sessions');
      const after = screen();
      expect(has(after, 'Moana · Ada, Ben')).toBe(true);
      expect(has(after, 'Someone')).toBe(false);
    });

    it('CONTROL-08D1044C6C81 the dialog is named for the title watched and its own close dismisses it without writing', async () => {
      const tree = await openNight();
      const dialog = dialogs(tree)[0];
      expect(dialog.props['aria-label']).toBe(NIGHT);

      (dialog.props.onClose as () => void)();

      expect(dialogs(screen())).toHaveLength(0);
      expect(writes('watch_sessions')).toHaveLength(0);
      expect(writes('watchlist_titles')).toHaveLength(0);
      expect(titleRow('title-moana')?.status).toBe('want');
    });

    it('CONTROL-43C8CEC244BB submitting the form logs the night for the title the dialog was opened on', async () => {
      db.seed('watchlist_titles', [MOANA, EARTH]);
      await click(tab(screen(), 'Watching'));
      const tree = await open(screen(), t('itemAction.markWatched', { name: 'Planet Earth' }));
      expect(dialogTitles(tree)).toEqual([t('watchlist.weWatchedTitle', { name: 'Planet Earth' })]);
      expect(form(tree).props.onSubmit).toBeTypeOf('function');

      await submit(form(tree));

      expect(nights()).toEqual([expect.objectContaining({ title_id: 'title-earth', title_name: 'Planet Earth', minutes: 50 })]);
      expect(titleRow('title-earth')?.status).toBe('watched');
      expect(titleRow('title-moana')?.status).toBe('want');
      expect(writes('watch_sessions')).toHaveLength(1);
    });

    it('CONTROL-69B55889F777 the When field starts on the family’s today and saves the day chosen', async () => {
      // 7pm on the 10th in Los Angeles is already the 11th in UTC and Tokyo.
      h.timeZone = 'America/Los_Angeles';
      vi.setSystemTime(new Date('2026-10-11T02:00:00Z'));
      const tree = await openNight();
      const input = field(tree, t('watchlist.when'));
      expect(name(input)).toBe('watched_on');
      expect(input.props).toMatchObject({ type: 'date', defaultValue: '2026-10-10' });

      await submit(form(tree), { [name(input)]: '2026-09-27' });

      expect(nights().map((r) => r.watched_on)).toEqual(['2026-09-27']);
      deliver(h, 'watch_sessions');
      const after = screen();
      expect(has(after, 'Sep 27')).toBe(true);
      // Not this month's night.
      expect(has(after, '0 watched this month')).toBe(true);
    });

    it('CONTROL-F464B614B6EF the Family rating select saves the stars chosen, or none', async () => {
      const tree = await openNight();
      const select = field(tree, t('watchlist.familyRating'));
      expect(name(select)).toBe('rating');
      expect(select.props.defaultValue).toBe('4');
      expect(optionValues(select)).toEqual(['', 5, 4, 3, 2, 1]);

      await submit(form(tree), { [name(select)]: '2' });
      expect(nights().map((r) => r.rating)).toEqual([2]);
      deliver(h, 'watch_sessions', 'watchlist_titles');
      expect(has(screen(), 'avg rating 2/5')).toBe(true);

      // "No rating" on another night saves no rating at all.
      await click(tab(screen(), 'Watching'));
      const next = await open(screen(), t('itemAction.markWatched', { name: 'Planet Earth' }));
      const again = field(next, t('watchlist.familyRating'));
      expect(text(nodes(again.props.children as ReactNode).filter((node) => node.type === 'option')[0])).toBe(t('watchlist.noRating'));
      await submit(form(next), { [name(again)]: '' });
      expect(nights().map((r) => r.rating)).toEqual([2, null]);
    });

    it('CONTROL-75278AEEB06A a Who watched chip takes a member out of the night and puts them back', async () => {
      const tree = await openNight();
      // Everyone on tonight's couch is in to begin with.
      expect(has(form(tree), t('watchlist.whoWatched'))).toBe(true);
      expect(who(tree, 'Ada').props.type).toBe('button');
      expect([pressed(who(tree, 'Ada')), pressed(who(tree, 'Ben'))]).toEqual([true, true]);

      await click(who(tree, 'Ada'));
      const without = screen();
      expect([pressed(who(without, 'Ada')), pressed(who(without, 'Ben'))]).toEqual([false, true]);
      // A chip is not the submit: nothing was logged by pressing it.
      expect(nights()).toEqual([]);

      await click(who(without, 'Ben'));
      await click(who(screen(), 'Ada'));
      const swapped = screen();
      expect([pressed(who(swapped, 'Ada')), pressed(who(swapped, 'Ben'))]).toEqual([true, false]);

      await submit(form(swapped));

      expect(nights().map((r) => r.member_ids)).toEqual([['member-1']]);
      deliver(h, 'watch_sessions');
      expect(has(screen(), 'Moana · Ada')).toBe(true);
      expect(has(screen(), 'Moana · Ada, Ben')).toBe(false);
    });

    it('the Who watched chips start from whoever is on tonight’s couch', async () => {
      db.seed('watchlist_titles', [MOANA]);
      await click(byName(screen(), 'Ben · 10', 'button'));
      const tree = await open(screen(), t('itemAction.markWatched', { name: 'Moana' }));
      expect([pressed(who(tree, 'Ada')), pressed(who(tree, 'Ben'))]).toEqual([true, false]);
    });

    it('CONTROL-E7AB036D8F8F the Notes field saves the note about the night, trimmed', async () => {
      const tree = await openNight();
      const area = field(tree, t('watchlist.notes'));
      expect(area.type).toBe('textarea');
      expect(name(area)).toBe('notes');
      expect(area.props.placeholder).toBe(t('watchlist.everyoneLovedTheEnding'));

      await submit(form(tree), { [name(area)]: '  Ben sang along \n' });

      expect(nights().map((r) => r.notes)).toEqual(['Ben sang along']);
    });

    it('CONTROL-29D77FC816EA Cancel closes the movie-night dialog without writing', async () => {
      const tree = await openNight();
      const cancel = byName(form(tree), t('watchlist.cancel'), 'button');
      expect(cancel.props.type).toBe('button');

      await click(cancel);

      expect(dialogs(screen())).toHaveLength(0);
      expect(writes('watch_sessions')).toHaveLength(0);
      expect(writes('watchlist_titles')).toHaveLength(0);
      expect(h.toasts).toEqual({ success: [], error: [] });
    });

    it('CONTROL-3FBDC61D567D Log movie night is the form’s submit button, busy while the night is being saved', async () => {
      const tree = await openNight();
      const save = byName(form(tree), t('watchlist.logMovieNight'), 'button');
      expect(save.props.type).toBe('submit');
      expect(save.props).toMatchObject({ disabled: false, 'data-loading': false });
      expect(allByName(form(tree), /./, 'button').filter((node) => node.props.type === 'submit')).toEqual([save]);

      let during: ReactNode = null;
      faultOn = (table, calls) => {
        if (table === 'watch_sessions' && calls.some((c) => c.method === 'insert')) during = screen();
        return null;
      };
      await submit(form(tree));

      expect(byName(form(during), t('watchlist.logMovieNight'), 'button').props).toMatchObject({ type: 'submit', disabled: true, 'data-loading': true });
      expect(nights()).toHaveLength(1);
      expect(dialogs(screen())).toHaveLength(0);
    });
  });
});
