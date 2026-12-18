// components/modules/weekend-module.tsx — the Weekend Planner. A family types a
// ZIP code, picks how far and how many days ahead, and searches for events; it
// keeps its own local calendar feeds beside the nationwide providers, and a
// shortlist of the events it means to go to. Every control on the screen is
// driven here the way a user would: type, pick, click, submit; and the outcome
// is read back from the request, the database, the screen and the toasts.
//
// The REAL WeekendModule, rendered with tests/helpers/module-harness.tsx against
// an InMemorySupabase. Only module boundaries are replaced: the realtime hook
// (the weekend tables are not in the realtime publication, so its list changes
// only when the component re-reads), the Supabase client, fetch, app context,
// toast, confirm, the locale provider and the UI primitives (plain host
// elements).
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { describeDbError } from '@/lib/supabase/errors';
import { createInMemorySupabase, withFaults, type FaultCall } from './helpers/in-memory-supabase';
import { allByName, byName, change, click, has, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const asked = vi.hoisted(() => [] as { title: string; body?: string }[]);

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).realtimeQueryModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
// The harness confirm, which also keeps what was asked.
vi.mock('@/components/ui/confirm', () => ({
  useConfirm: () => async (request: { title: string; body?: string }) => { asked.push(request); return h.confirmAnswer; },
}));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
// The shared ErrorState with its retry button, so the retry is reachable as the user sees it.
vi.mock('@/components/ui/states', async () => {
  const { ui } = await import('./helpers/module-harness');
  const { createElement: el } = await import('react');
  return {
    ...ui,
    ErrorState: ({ message, onRetry }: { message: string; onRetry?: () => void }) => el('div', { role: 'alert' },
      message, onRetry ? el('button', { onClick: onRetry }, 'Try again') : null),
  };
});

const { WeekendModule } = await import('@/components/modules/weekend-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const FAMILY = h.app.familyId;
const fail = { code: 'XX000', message: 'database unavailable' };
const failed = describeDbError(fail);

let db: ReturnType<typeof createInMemorySupabase>;
let faultOn: ((table: string, calls: FaultCall[]) => typeof fail | null) | null;
/** Holds the next insert into weekend_feeds until released, as a slow network would. */
let slowInsert: Promise<void> | null;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  // Tuesday 13 October 2026, noon where the family is.
  vi.setSystemTime(new Date('2026-10-13T19:00:00Z'));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase({
    uniques: { weekend_feeds: [['family_id', 'url']] },
    defaults: { weekend_feeds: { is_active: true, last_status: null, last_count: 0, last_fetched_at: null }, weekend_plans: { notes: null } },
  });
  faultOn = null;
  slowInsert = null;
  const faulting = withFaults(db, (table, calls) => faultOn?.(table, calls) ?? null);
  h.db = {
    table: (name: string) => db.table(name),
    from: (table: string) => {
      const builder = faulting.from(table);
      const gate = slowInsert;
      if (!gate || table !== 'weekend_feeds') return builder;
      // Only the insert waits: once it has been asked for, later reads of the table go straight through.
      return { insert: (row: Record<string, unknown>) => { slowInsert = null; return ({ then: (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => gate.then(() => builder.insert(row)).then(resolve, reject) }); } };
    },
  };
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.confirmAnswer = true;
  h.timeZone = 'America/Los_Angeles';
  asked.length = 0;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const screen = () => render(h.hooks, createElement(WeekendModule));
const writes = (table: string) => h.calls.filter((call) => call.table === table && call.calls.some((c) => c === 'insert' || c === 'update' || c === 'delete'));
const optionValues = (select: Node) => nodes(select.props.children as ReactNode).filter((node) => node.type === 'option').map((node) => String(node.props.value));
const one = (found: Node[], what: string): Node => {
  if (found.length !== 1) throw new Error(`expected one ${what}, found ${found.length}`);
  return found[0];
};
const byPlaceholder = (tree: ReactNode, placeholder: string) =>
  one(nodes(tree).filter((node) => node.type === 'input' && node.props.placeholder === placeholder), `input with placeholder ${placeholder}`);

function event(id: string, title: string, starts_at: string, extra: Record<string, unknown> = {}) {
  return {
    id, family_id: FAMILY, source: 'feed:Library', external_id: id, title, category: null, description: null,
    venue_name: null, address: null, city: null, region: null, postal_code: null, latitude: null, longitude: null,
    starts_at, ends_at: null, url: null, image_url: null, price_min_cents: null, price_max_cents: null, currency: 'USD',
    distance_miles: null, is_family_friendly: false, search_zip: '94110', search_radius: 25, discovered_at: starts_at, created_by: 'user-1', ...extra,
  };
}
// Saturday the 17th at 10 AM Pacific: inside the default six days.
const PUMPKIN = event('event-near', 'Pumpkin patch', '2026-10-17T17:00:00Z', { url: 'https://tickets.example/pumpkin?seat=1' });
// Wednesday the 21st: eight days out — past six days, inside ten.
const LANTERN = event('event-far', 'Lantern walk', '2026-10-21T20:00:00Z');
const LIBRARY = { id: 'feed-1', family_id: FAMILY, label: 'Library', url: 'https://library.example/events.ics', kind: 'ics', is_active: true, last_status: 'ok', last_count: 4, created_by: 'user-1' };
const PARKS = { id: 'feed-2', family_id: FAMILY, label: 'Parks', url: 'https://parks.example/feed.xml', kind: 'rss', is_active: false, last_status: 'HTTP 500', last_count: 0, created_by: 'user-1' };
const PLAN = { id: 'plan-1', family_id: FAMILY, event_id: 'event-near', status: 'interested', created_by: 'user-1' };

const reply = (body: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
type Call = [string, { method: string; headers: Record<string, string>; body: string }];
/** Stub the discover route; the answer may write to the database first, as the route does. */
function discoverAnswers(answer: () => Response | Promise<Response>) {
  const fetchMock = vi.fn(async (..._args: unknown[]) => answer());
  vi.stubGlobal('fetch', fetchMock);
  return { fetchMock, sent: () => (fetchMock.mock.calls as unknown as Call[]).map(([url, init]) => ({ url, method: init.method, body: JSON.parse(init.body) as Record<string, unknown> })) };
}
const found = (count: number) => reply({ count, zip: '94110', radius: 25, days: 6, sources: ['feed:Library'], errors: {} });

const zipInput = (tree: ReactNode) => byPlaceholder(tree, t('weekend.zipCodeEG90210'));
const findButton = (tree: ReactNode) => byName(tree, 'Find events', 'button');
const sourcesToggle = (tree: ReactNode) => byName(tree, /^Local sources/, 'button');
const feedRows = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'li' && nodes(node).some((n) => n.type === 'input' && n.props.type === 'checkbox'));
const feedRow = (tree: ReactNode, label: string) => one(feedRows(tree).filter((row) => has(row, label)), `source row for ${label}`);
const feedBox = (row: Node) => one(nodes(row).filter((n) => n.type === 'input' && n.props.type === 'checkbox'), 'checkbox');
const feedForm = (tree: ReactNode) => one(nodes(tree).filter((node) => node.type === 'form'), 'form');
const labelInput = (tree: ReactNode) => byPlaceholder(feedForm(tree), t('weekend.nameEGCityCalendar'));
const urlInput = (tree: ReactNode) => byPlaceholder(feedForm(tree), 'https://…/events.ics');
const kindSelect = (tree: ReactNode) => byName(feedForm(tree), 'Type', 'select');
const addButton = (tree: ReactNode) => byName(feedForm(tree), 'Add', 'button');
const shortlistRows = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'li' && nodes(node).some((n) => n.type === 'select' && n.props['aria-label'] === 'Status'));
const statusSelect = (tree: ReactNode) => byName(one(shortlistRows(tree), 'shortlist row'), 'Status', 'select');
const eventCard = (tree: ReactNode, title: string) => {
  const cards = nodes(tree).filter((node) => node.type === 'div' && nodes(node).some((n) => n.type === 'p' && text(n) === title) && typeof node.props.className === 'string' && node.props.className.includes('overflow-hidden'));
  return one(cards, `event card for ${title}`);
};

async function openSources(): Promise<ReactNode> {
  await click(sourcesToggle(screen()));
  return screen();
}
/** Fill the add-a-source form the way a user would: type the name, type the link. */
function typeSource(label: string, url: string): ReactNode {
  change(labelInput(screen()), label);
  change(urlInput(screen()), url);
  return screen();
}

describe('the weekend planner', () => {
  describe('searching', () => {
    it('CONTROL-4D48F91436F3 the ZIP box keeps only five digits, and Enter in it runs the search', async () => {
      const { sent } = discoverAnswers(() => found(0));
      const input = zipInput(screen());
      expect(input.props.value).toBe('');
      expect(input.props.inputMode).toBe('numeric');
      expect(input.props.maxLength).toBe(5);

      change(input, 'zip 60-614 99');
      expect(zipInput(screen()).props.value).toBe('60614');

      const onKeyDown = zipInput(screen()).props.onKeyDown as (event: { key: string }) => unknown;
      await onKeyDown({ key: 'a' });
      await settle();
      expect(sent()).toEqual([]);

      await onKeyDown({ key: 'Enter' });
      await settle();
      expect(sent()).toEqual([{ url: '/api/weekend/discover', method: 'POST', body: { zip: '60614', radius: 25, days: 6 } }]);
    });

    it('Enter in the ZIP box while a search is in flight does not search again', async () => {
      const pending: (() => void)[] = [];
      const { sent } = discoverAnswers(() => new Promise<Response>((resolve) => { pending.push(() => resolve(found(0))); }));
      change(zipInput(screen()), '60614');
      const press = () => (zipInput(screen()).props.onKeyDown as (event: { key: string }) => unknown)({ key: 'Enter' });

      const first = press();
      await settle();
      expect(findButton(screen()).props.disabled).toBe(true);
      const second = press();
      await settle();
      expect(sent()).toHaveLength(1);

      pending.forEach((release) => release());
      await Promise.all([first, second]);
      await settle();
      expect(findButton(screen()).props.disabled).toBe(false);
      expect(sent()).toHaveLength(1);
    });

    it('the ZIP box, radius and days start from the family\'s most recent search, until someone types', async () => {
      db.seed('weekend_searches', [
        { id: 's-old', family_id: FAMILY, zip: '10001', radius_miles: 5, days: 3, result_count: 0, last_run_at: '2026-10-01T19:00:00Z', created_by: 'user-1' },
        { id: 's-new', family_id: FAMILY, zip: '94110', radius_miles: 50, days: 10, result_count: 2, last_run_at: '2026-10-12T19:00:00Z', created_by: 'user-1' },
      ]);
      const tree = screen();
      expect(zipInput(tree).props.value).toBe('94110');
      expect(byName(tree, 'Search radius', 'select').props.value).toBe('50');
      expect(byName(tree, 'Days ahead', 'select').props.value).toBe('10');

      change(zipInput(tree), '303');
      expect(zipInput(screen()).props.value).toBe('303');
    });

    it('CONTROL-8186DF67DF4C the radius picker offers each distance and the search goes that far', async () => {
      const { sent } = discoverAnswers(() => found(0));
      change(zipInput(screen()), '94110');
      const radius = byName(screen(), 'Search radius', 'select');
      expect(radius.props.value).toBe('25');
      expect(optionValues(radius)).toEqual(['5', '10', '25', '50', '75', '100']);
      expect(text(radius)).toContain('Within 75 mi');

      change(radius, '75');
      expect(byName(screen(), 'Search radius', 'select').props.value).toBe('75');

      await click(findButton(screen()));
      expect(sent().map((call) => call.body)).toEqual([{ zip: '94110', radius: 75, days: 6 }]);
    });

    it('CONTROL-01198A008116 the days picker widens the list on screen and the search looks that far ahead', async () => {
      db.seed('weekend_events', [PUMPKIN, LANTERN]);
      const { sent } = discoverAnswers(() => found(0));
      const before = screen();
      const days = byName(before, 'Days ahead', 'select');
      expect(days.props.value).toBe('6');
      expect(optionValues(days)).toEqual(['3', '6', '10', '14']);
      expect(has(before, 'Pumpkin patch')).toBe(true);
      expect(has(before, 'Lantern walk')).toBe(false);

      change(days, '10');
      const wider = screen();
      expect(byName(wider, 'Days ahead', 'select').props.value).toBe('10');
      expect(has(wider, 'Lantern walk')).toBe(true);

      change(byName(wider, 'Days ahead', 'select'), '3');
      const narrower = screen();
      expect(has(narrower, 'Pumpkin patch')).toBe(false);
      expect(has(narrower, t('weekend.noUpcomingEventsYet'))).toBe(true);

      change(zipInput(narrower), '94110');
      await click(findButton(screen()));
      expect(sent().map((call) => call.body)).toEqual([{ zip: '94110', radius: 25, days: 3 }]);
    });

    it('CONTROL-6E48B710E924 Find events refuses a short ZIP, and otherwise searches, waits, reports and lists what was found', async () => {
      let release!: (response: Response) => void;
      const { fetchMock, sent } = discoverAnswers(() => new Promise<Response>((resolve) => { release = resolve; }));

      // Four digits is not a ZIP code: nothing is sent.
      change(zipInput(screen()), '9411');
      await click(findButton(screen()));
      expect(h.toasts.error).toEqual([t('weekendModule.enterAValid5Digit')]);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(findButton(screen()).props.disabled).toBe(false);

      change(zipInput(screen()), '94110');
      expect(has(screen(), 'Pumpkin patch')).toBe(false);
      const running = (findButton(screen()).props.onClick as () => Promise<void>)();
      await settle();
      expect(sent()).toEqual([{ url: '/api/weekend/discover', method: 'POST', body: { zip: '94110', radius: 25, days: 6 } }]);
      // While the search runs the button is spinning and cannot be pressed again.
      expect(findButton(screen()).props.disabled).toBe(true);
      expect(findButton(screen()).props['data-loading']).toBe(true);

      // The route writes what it found, then answers.
      db.seed('weekend_events', [PUMPKIN]);
      release(found(1));
      await running;
      await settle();

      expect(h.toasts.success).toEqual([t('weekend.foundOneEventNear', { zip: '94110' })]);
      expect(h.refreshes).toEqual(['weekend_events', 'weekend_plans', 'weekend_searches', 'weekend_feeds']);
      const after = screen();
      expect(findButton(after).props.disabled).toBe(false);
      expect(has(after, 'Pumpkin patch')).toBe(true);
      expect(has(after, 'Saturday, Oct 17 · 1 event')).toBe(true);
    });

    it('Find events says how many it found, shows the route\'s own refusal, and reports a dropped connection', async () => {
      change(zipInput(screen()), '94110');

      discoverAnswers(() => reply({ count: 3, zip: '94110', radius: 25, days: 6, errors: {} }));
      await click(findButton(screen()));
      expect(h.toasts.success).toEqual([t('weekend.foundEventsNear', { n: 3, zip: '94110' })]);

      discoverAnswers(() => reply({ error: 'Too many searches. Try again in a minute.' }, 429));
      await click(findButton(screen()));
      expect(h.toasts.error).toEqual(['Too many searches. Try again in a minute.']);

      discoverAnswers(() => { throw new TypeError('fetch failed'); });
      await click(findButton(screen()));
      expect(h.toasts.error).toEqual(['Too many searches. Try again in a minute.', t('weekendModule.networkError')]);
      expect(findButton(screen()).props.disabled).toBe(false);
      expect(h.toasts.success).toHaveLength(1);
    });
  });

  describe('local sources', () => {
    it('CONTROL-1B3A905D2E76 the Local sources toggle counts the active feeds and opens and closes the panel', async () => {
      db.seed('weekend_feeds', [LIBRARY, PARKS]);
      const closed = screen();
      expect(text(sourcesToggle(closed)).trim()).toBe('Local sources (1 active)');
      expect(nodes(closed).filter((node) => node.type === 'form')).toHaveLength(0);
      expect(has(closed, 'https://library.example/events.ics')).toBe(false);

      await click(sourcesToggle(closed));
      const open = screen();
      expect(feedRows(open)).toHaveLength(2);
      expect(has(feedRow(open, 'Library'), '✓ 4 found')).toBe(true);
      expect(has(feedRow(open, 'Parks'), '⚠ HTTP 500')).toBe(true);
      expect(nodes(open).filter((node) => node.type === 'form')).toHaveLength(1);

      await click(sourcesToggle(open));
      const closedAgain = screen();
      expect(feedRows(closedAgain)).toHaveLength(0);
      expect(nodes(closedAgain).filter((node) => node.type === 'form')).toHaveLength(0);
    });

    it('CONTROL-19F220251D9B a source\'s Active checkbox turns that feed off and on, and reports a refused or failed change', async () => {
      db.seed('weekend_feeds', [LIBRARY, PARKS]);
      const open = await openSources();
      const box = feedBox(feedRow(open, 'Library'));
      expect(box.props.title).toBe('Active');
      expect(box.props.checked).toBe(true);
      expect(feedBox(feedRow(open, 'Parks')).props.checked).toBe(false);

      await (box.props.onChange as () => Promise<void>)();
      await settle();
      expect(db.table('weekend_feeds').find((row) => row.id === 'feed-1')).toMatchObject({ is_active: false });
      expect(db.table('weekend_feeds').find((row) => row.id === 'feed-2')).toMatchObject({ is_active: false });
      const off = screen();
      expect(feedBox(feedRow(off, 'Library')).props.checked).toBe(false);
      expect(text(sourcesToggle(off)).trim()).toBe('Local sources (0 active)');

      await (feedBox(feedRow(off, 'Parks')).props.onChange as () => Promise<void>)();
      await settle();
      expect(db.table('weekend_feeds').find((row) => row.id === 'feed-2')).toMatchObject({ is_active: true });
      expect(feedBox(feedRow(screen(), 'Parks')).props.checked).toBe(true);
      expect(h.toasts.error).toEqual([]);

      // The database fails: said, and the box stays as it was.
      faultOn = (table, calls) => (table === 'weekend_feeds' && calls.some((c) => c.method === 'update') ? fail : null);
      await (feedBox(feedRow(screen(), 'Parks')).props.onChange as () => Promise<void>)();
      await settle();
      expect(h.toasts.error).toEqual([failed]);
      expect(feedBox(feedRow(screen(), 'Parks')).props.checked).toBe(true);

      // The row is refused (no error, no rows): said too.
      faultOn = null;
      db.replace('weekend_feeds', db.table('weekend_feeds').filter((row) => row.id !== 'feed-2'));
      await (feedBox(feedRow(screen(), 'Parks')).props.onChange as () => Promise<void>)();
      await settle();
      expect(h.toasts.error).toEqual([failed, t('errors.thatChangeWasNotSaved')]);
    });

    it('CONTROL-A0F3EFD2BA08 a source\'s address opens that feed in a new tab, and a non-web address is not a link', async () => {
      db.seed('weekend_feeds', [LIBRARY, { ...PARKS, url: 'javascript:alert(1)' }]);
      const open = await openSources();
      const link = one(nodes(feedRow(open, 'Library')).filter((node) => node.type === 'a'), 'link');
      expect(text(link)).toBe('https://library.example/events.ics');
      expect(link.props.href).toBe('https://library.example/events.ics');
      expect(link.props.target).toBe('_blank');
      expect(link.props.rel).toBe('noopener noreferrer');

      const unsafe = one(nodes(feedRow(open, 'Parks')).filter((node) => node.type === 'a'), 'link');
      expect(unsafe.props.href).toBeUndefined();
    });

    it('CONTROL-4ED78D276748 a source\'s Delete button asks first, removes only that feed from the list, and reports a failed or refused delete', async () => {
      db.seed('weekend_feeds', [LIBRARY, PARKS]);
      const answers = [false, true, true, true];
      const ask = vi.fn((_question?: string) => answers.shift() ?? false);
      vi.stubGlobal('confirm', ask);
      const open = await openSources();
      const remove = byName(feedRow(open, 'Parks'), 'Delete', 'button');

      // Declined: nothing is deleted.
      await click(remove);
      expect(ask).toHaveBeenLastCalledWith(t('weekendModule.removeThisSource'));
      expect(writes('weekend_feeds')).toEqual([]);
      expect(db.table('weekend_feeds')).toHaveLength(2);

      // The database fails: said, and the feed stays.
      faultOn = (table, calls) => (table === 'weekend_feeds' && calls.some((c) => c.method === 'delete') ? fail : null);
      await click(byName(feedRow(screen(), 'Parks'), 'Delete', 'button'));
      expect(h.toasts.error).toEqual([failed]);
      expect(feedRows(screen())).toHaveLength(2);

      // Accepted: that feed, and only that feed, is gone from the database and the screen.
      faultOn = null;
      await click(byName(feedRow(screen(), 'Parks'), 'Delete', 'button'));
      expect(db.table('weekend_feeds').map((row) => row.id)).toEqual(['feed-1']);
      const after = screen();
      expect(feedRows(after)).toHaveLength(1);
      expect(has(after, 'https://parks.example/feed.xml')).toBe(false);
      expect(has(after, 'https://library.example/events.ics')).toBe(true);

      // A refused delete (no error, no rows) is said, not passed off as done.
      const stale = byName(feedRow(after, 'Library'), 'Delete', 'button');
      db.replace('weekend_feeds', []);
      await click(stale);
      expect(h.toasts.error).toEqual([failed, t('errors.thatChangeWasNotSaved')]);
      expect(ask).toHaveBeenCalledTimes(4);
    });

    it('CONTROL-B105A66F17D2 the add-a-source form refuses a blank name or link and a link that is not a URL, before anything is written', async () => {
      await openSources();

      await submit(feedForm(screen()));
      expect(h.toasts.error).toEqual([t('weekendModule.nameAndUrlRequired')]);

      typeSource('   ', 'https://city.example/events.ics');
      await submit(feedForm(screen()));
      typeSource('City calendar', '   ');
      await submit(feedForm(screen()));
      expect(h.toasts.error).toEqual(Array(3).fill(t('weekendModule.nameAndUrlRequired')));

      typeSource('City calendar', 'city events page');
      await submit(feedForm(screen()));
      expect(h.toasts.error[3]).toBe(t('weekendModule.enterAValidUrl'));
      expect(writes('weekend_feeds')).toEqual([]);
      expect(db.table('weekend_feeds')).toEqual([]);
      // What was typed is still there to correct, and the button is live again.
      expect(labelInput(screen()).props.value).toBe('City calendar');
      expect(urlInput(screen()).props.value).toBe('city events page');
      expect(addButton(screen()).props.disabled).toBe(false);
    });

    it('CONTROL-B105A66F17D2 the add-a-source form saves the feed for this family, says so and empties itself; a failed save keeps what was typed', async () => {
      db.seed('weekend_feeds', [LIBRARY]);
      await openSources();

      // The database fails: said, nothing cleared.
      faultOn = (table, calls) => (table === 'weekend_feeds' && calls.some((c) => c.method === 'insert') ? fail : null);
      typeSource('City calendar', 'https://city.example/events.ics');
      await submit(feedForm(screen()));
      expect(h.toasts.error).toEqual([failed]);
      expect(h.toasts.success).toEqual([]);
      expect(labelInput(screen()).props.value).toBe('City calendar');
      expect(urlInput(screen()).props.value).toBe('https://city.example/events.ics');

      faultOn = null;
      await submit(feedForm(screen()));
      expect(db.table('weekend_feeds')).toHaveLength(2);
      expect(db.table('weekend_feeds')[1]).toMatchObject({ family_id: FAMILY, label: 'City calendar', url: 'https://city.example/events.ics', kind: 'ics', created_by: 'user-1', is_active: true });
      expect(h.toasts.success).toEqual([t('weekendModule.sourceAdded')]);
      const after = screen();
      expect(labelInput(after).props.value).toBe('');
      expect(urlInput(after).props.value).toBe('');
      expect(kindSelect(after).props.value).toBe('ics');

      // The same link twice is one source: the database refuses it and the family is told.
      typeSource('City again', 'https://city.example/events.ics');
      await submit(feedForm(screen()));
      expect(db.table('weekend_feeds')).toHaveLength(2);
      expect(h.toasts.error).toHaveLength(2);
      expect(h.toasts.success).toHaveLength(1);
    });

    it('CONTROL-B105A66F17D2 a source just added is in the list and the active count, without a reload', async () => {
      db.seed('weekend_feeds', [LIBRARY]);
      await openSources();
      expect(feedRows(screen())).toHaveLength(1);

      typeSource('City calendar', 'https://city.example/events.ics');
      await submit(feedForm(screen()));

      expect(h.toasts.success).toEqual([t('weekendModule.sourceAdded')]);
      const after = screen();
      expect(feedRows(after)).toHaveLength(2);
      expect(has(feedRow(after, 'City calendar'), 'https://city.example/events.ics')).toBe(true);
      expect(feedBox(feedRow(after, 'City calendar')).props.checked).toBe(true);
      expect(text(sourcesToggle(after)).trim()).toBe('Local sources (2 active)');
    });

    it('CONTROL-892D9BEF507D the name box holds what is typed and is saved trimmed as the source\'s name', async () => {
      const open = await openSources();
      const name = labelInput(open);
      expect(name.props.value).toBe('');

      change(name, '  Parks & Rec  ');
      expect(labelInput(screen()).props.value).toBe('  Parks & Rec  ');
      change(urlInput(screen()), 'https://parks.example/cal.ics');
      await submit(feedForm(screen()));

      expect(db.table('weekend_feeds')).toHaveLength(1);
      expect(db.table('weekend_feeds')[0].label).toBe('Parks & Rec');
    });

    it('CONTROL-977E5DB6C4F5 the link box holds what is typed and is saved trimmed as the source\'s address', async () => {
      const open = await openSources();
      const url = urlInput(open);
      expect(url.props.value).toBe('');

      change(url, '  https://schools.example/district/calendar.ics ');
      expect(urlInput(screen()).props.value).toBe('  https://schools.example/district/calendar.ics ');
      change(labelInput(screen()), 'School district');
      await submit(feedForm(screen()));

      expect(db.table('weekend_feeds')).toHaveLength(1);
      expect(db.table('weekend_feeds')[0].url).toBe('https://schools.example/district/calendar.ics');
    });

    it('CONTROL-F0A236CF8495 the Type picker offers ICS and RSS and the feed is saved as the kind picked', async () => {
      const open = await openSources();
      const kind = kindSelect(open);
      expect(kind.props.value).toBe('ics');
      expect(optionValues(kind)).toEqual(['ics', 'rss']);

      change(kind, 'rss');
      expect(kindSelect(screen()).props.value).toBe('rss');
      typeSource('Museum news', 'https://museum.example/feed.xml');
      // Typing in the other boxes does not undo the pick.
      expect(kindSelect(screen()).props.value).toBe('rss');
      await submit(feedForm(screen()));

      expect(db.table('weekend_feeds')).toHaveLength(1);
      expect(db.table('weekend_feeds')[0]).toMatchObject({ label: 'Museum news', kind: 'rss' });
    });

    it('CONTROL-22D2163B9DAB the Add button submits the form, and while the save is in flight it is disabled and a second submit adds nothing', async () => {
      const open = await openSources();
      const add = addButton(open);
      expect(add.props.type).toBe('submit');
      expect(add.props.onClick).toBeUndefined();
      expect(add.props.disabled).toBe(false);

      typeSource('City calendar', 'https://city.example/events.ics');
      let release!: () => void;
      slowInsert = new Promise<void>((resolve) => { release = resolve; });
      const onSubmit = feedForm(screen()).props.onSubmit as (event: { preventDefault(): void }) => Promise<void>;
      const first = onSubmit({ preventDefault() {} });
      await settle();
      expect(addButton(screen()).props.disabled).toBe(true);
      expect(addButton(screen()).props['data-loading']).toBe(true);

      // Enter pressed again while it saves: the browser's own submit is still prevented, and nothing more is written.
      const preventDefault = vi.fn();
      await (feedForm(screen()).props.onSubmit as (event: { preventDefault(): void }) => Promise<void>)({ preventDefault });
      expect(preventDefault).toHaveBeenCalledTimes(1);

      release();
      await first;
      await settle();
      expect(db.table('weekend_feeds')).toHaveLength(1);
      expect(writes('weekend_feeds')).toHaveLength(1);
      expect(h.toasts.success).toEqual([t('weekendModule.sourceAdded')]);
      expect(addButton(screen()).props.disabled).toBe(false);
    });
  });

  describe('the shortlist', () => {
    it('CONTROL-65B7E7E07CA8 a shortlisted event\'s Status picker saves the new status, and reports a failed or refused change', async () => {
      db.seed('weekend_events', [PUMPKIN]);
      db.seed('weekend_plans', [PLAN]);
      const tree = screen();
      expect(has(tree, 'Your shortlist (1)')).toBe(true);
      expect(has(one(shortlistRows(tree), 'shortlist row'), 'Saturday, Oct 17 · 10:00 AM')).toBe(true);
      const status = statusSelect(tree);
      expect(status.props.value).toBe('interested');
      expect(optionValues(status)).toEqual(['interested', 'going', 'maybe', 'passed']);

      // The database fails: said, nothing claimed.
      faultOn = (table, calls) => (table === 'weekend_plans' && calls.some((c) => c.method === 'update') ? fail : null);
      change(status, 'going');
      await settle();
      expect(h.toasts.error).toEqual([failed]);
      expect(h.toasts.success).toEqual([]);
      expect(db.table('weekend_plans')[0].status).toBe('interested');

      faultOn = null;
      change(statusSelect(screen()), 'going');
      await settle();
      expect(db.table('weekend_plans')).toHaveLength(1);
      expect(db.table('weekend_plans')[0]).toMatchObject({ id: 'plan-1', event_id: 'event-near', status: 'going' });
      expect(h.toasts.success).toEqual(['Updated']);

      // The plan is refused (no error, no rows): said, not passed off as updated.
      const stale = statusSelect(screen());
      db.replace('weekend_plans', []);
      change(stale, 'maybe');
      await settle();
      expect(h.toasts.error).toEqual([failed, t('errors.thatChangeWasNotSaved')]);
      expect(h.toasts.success).toEqual(['Updated']);
    });

    it('CONTROL-65B7E7E07CA8 a status just picked is what the shortlist and the event card show, without a reload', async () => {
      db.seed('weekend_events', [PUMPKIN]);
      db.seed('weekend_plans', [PLAN]);
      const before = screen();
      expect(has(eventCard(before, 'Pumpkin patch'), 'Interested')).toBe(true);

      change(statusSelect(before), 'going');
      await settle();

      expect(h.toasts.success).toEqual(['Updated']);
      const after = screen();
      expect(statusSelect(after).props.value).toBe('going');
      const badge = one(nodes(one(shortlistRows(after), 'shortlist row')).filter((node) => node.type === 'span'), 'status badge');
      expect(text(badge)).toBe('Going');
      expect(has(eventCard(after, 'Pumpkin patch'), 'Going')).toBe(true);
      expect(has(eventCard(after, 'Pumpkin patch'), 'Interested')).toBe(false);
    });

    it('CONTROL-3E6EAD2FC59F a shortlisted event\'s Remove button asks by name first, deletes the plan, and reports a failed or refused removal', async () => {
      db.seed('weekend_events', [PUMPKIN]);
      db.seed('weekend_plans', [PLAN]);
      const remove = () => byName(one(shortlistRows(screen()), 'shortlist row'), 'Remove', 'button');

      // Declined: the plan stays.
      h.confirmAnswer = false;
      await click(remove());
      expect(asked).toEqual([{ title: t('confirm.removeNamed', { name: 'Pumpkin patch' }), body: t('confirm.cannotBeUndone') }]);
      expect(writes('weekend_plans')).toEqual([]);
      expect(db.table('weekend_plans')).toHaveLength(1);

      // The database fails: said, and the plan stays.
      h.confirmAnswer = true;
      faultOn = (table, calls) => (table === 'weekend_plans' && calls.some((c) => c.method === 'delete') ? fail : null);
      await click(remove());
      expect(h.toasts.error).toEqual([failed]);
      expect(db.table('weekend_plans')).toHaveLength(1);
      expect(h.toasts.success).toEqual([]);

      faultOn = null;
      const stale = remove();
      await click(remove());
      expect(db.table('weekend_plans')).toEqual([]);
      expect(h.toasts.success).toEqual([t('weekendModule.removed')]);

      // A second tap on a plan already gone is refused (no rows), and said.
      await click(stale);
      expect(h.toasts.error).toEqual([failed, t('errors.thatChangeWasNotSaved')]);
      expect(h.toasts.success).toHaveLength(1);
      expect(asked).toHaveLength(4);
    });

    it('CONTROL-3E6EAD2FC59F a plan just removed leaves the shortlist, and its event can be saved again, without a reload', async () => {
      db.seed('weekend_events', [PUMPKIN]);
      db.seed('weekend_plans', [PLAN]);
      const before = screen();
      expect(shortlistRows(before)).toHaveLength(1);
      expect(allByName(before, 'Save', 'button')).toHaveLength(0);

      await click(byName(one(shortlistRows(before), 'shortlist row'), 'Remove', 'button'));

      expect(h.toasts.success).toEqual([t('weekendModule.removed')]);
      const after = screen();
      expect(shortlistRows(after)).toHaveLength(0);
      expect(has(after, 'Your shortlist')).toBe(false);
      expect(allByName(eventCard(after, 'Pumpkin patch'), 'Save', 'button')).toHaveLength(1);
    });
  });

  describe('what is on', () => {
    it('CONTROL-F4DD5B03933E a failed read shows the error with a retry that re-reads all four lists', async () => {
      db.seed('weekend_events', [PUMPKIN]);
      h.readErrors = { weekend_plans: 'network down' };
      const broken = screen();
      expect(nodes(broken).filter((node) => node.props.role === 'alert')).toHaveLength(1);
      expect(has(broken, t('weekendModule.couldNotLoadWeekendPlanner'))).toBe(true);
      expect(has(broken, 'Pumpkin patch')).toBe(false);

      await click(byName(broken, 'Try again', 'button'));

      expect(h.refreshes).toEqual(['weekend_events', 'weekend_plans', 'weekend_searches', 'weekend_feeds']);
      const healed = screen();
      expect(nodes(healed).filter((node) => node.props.role === 'alert')).toHaveLength(0);
      expect(has(healed, 'Pumpkin patch')).toBe(true);
    });

    it('CONTROL-066FA74C0B47 an event\'s Save button puts it on the family\'s shortlist as Interested, and reports a failed save', async () => {
      db.seed('weekend_events', [PUMPKIN, event('event-other', 'Corn maze', '2026-10-18T18:00:00Z')]);
      const tree = screen();
      expect(shortlistRows(tree)).toHaveLength(0);
      const save = byName(eventCard(tree, 'Pumpkin patch'), 'Save', 'button');

      // The database fails: said, nothing claimed.
      faultOn = (table, calls) => (table === 'weekend_plans' && calls.some((c) => c.method === 'insert') ? fail : null);
      await click(save);
      expect(h.toasts.error).toEqual([failed]);
      expect(h.toasts.success).toEqual([]);
      expect(db.table('weekend_plans')).toEqual([]);

      faultOn = null;
      await click(byName(eventCard(screen(), 'Pumpkin patch'), 'Save', 'button'));
      expect(db.table('weekend_plans')).toHaveLength(1);
      expect(db.table('weekend_plans')[0]).toMatchObject({ family_id: FAMILY, event_id: 'event-near', status: 'interested', created_by: 'user-1' });
      expect(h.toasts.success).toEqual(['Saved to plans']);
    });

    it('CONTROL-066FA74C0B47 an event just saved is on the shortlist and its card says Interested, without a reload', async () => {
      db.seed('weekend_events', [PUMPKIN, event('event-other', 'Corn maze', '2026-10-18T18:00:00Z')]);

      await click(byName(eventCard(screen(), 'Pumpkin patch'), 'Save', 'button'));

      expect(h.toasts.success).toEqual(['Saved to plans']);
      const after = screen();
      expect(has(after, 'Your shortlist (1)')).toBe(true);
      expect(has(one(shortlistRows(after), 'shortlist row'), 'Pumpkin patch')).toBe(true);
      expect(statusSelect(after).props.value).toBe('interested');
      // The saved card offers no second Save (a second tap would be a second plan); the other card still does.
      expect(allByName(eventCard(after, 'Pumpkin patch'), 'Save', 'button')).toHaveLength(0);
      expect(has(eventCard(after, 'Pumpkin patch'), 'Interested')).toBe(true);
      expect(allByName(eventCard(after, 'Corn maze'), 'Save', 'button')).toHaveLength(1);
      expect(db.table('weekend_plans')).toHaveLength(1);
    });

    it('CONTROL-002F00CC436F an event\'s Tickets link opens the event\'s page in a new tab, and an event without a page has no link', async () => {
      db.seed('weekend_events', [PUMPKIN, event('event-other', 'Corn maze', '2026-10-18T18:00:00Z')]);
      const tree = screen();
      const link = byName(eventCard(tree, 'Pumpkin patch'), 'Tickets', 'a');
      expect(link.props.href).toBe('https://tickets.example/pumpkin?seat=1');
      expect(link.props.target).toBe('_blank');
      expect(link.props.rel).toBe('noopener noreferrer');
      expect(allByName(eventCard(tree, 'Corn maze'), 'Tickets', 'a')).toHaveLength(0);
    });
  });
});
