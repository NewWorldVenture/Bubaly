// components/modules/relationship-module.tsx — the Relationship Helper. A couple
// keeps the dates that matter (relationship_dates), the gift ideas they are
// collecting (relationship_gift_ideas) and what the partner likes
// (relationship_profile); the helper can pull ideas from the partner's wish
// list and ask the AI for a digest. Every control on the screen and in its four
// dialogs is driven here the way a user would: click, type, pick, submit; and
// the outcome is read back from the database, the screen and the toasts.
//
// The REAL RelationshipModule, rendered with tests/helpers/module-harness.tsx
// against an InMemorySupabase. Only module boundaries are replaced: the
// realtime hook, the Supabase client, the three server actions, `fetch`, app
// context, toast, confirm, the locale provider and the UI primitives (plain
// host elements).
//
// The screen is the realtime hook's list. relationship_dates, _gift_ideas and
// _profile are published (lib/realtime/published-tables.ts), so an INSERT or an
// UPDATE reaches the screen as an event; `deliver` stands for that event and is
// called only after a write that produces one. A DELETE on these tables
// produces none (DELETE_BLIND_ACCEPTED), so no test here delivers after one.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { describeDbError } from '@/lib/supabase/errors';
import { createInMemorySupabase, withFaults, type FaultCall } from './helpers/in-memory-supabase';
import { allByName, byName, change, click, deliver, form, has, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import { at } from './helpers/source-order';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
type ActionResult = { ok: true; onCalendar?: boolean } | { ok: false; error: string };
const actions = vi.hoisted(() => ({
  toggle: vi.fn<(id: string) => Promise<ActionResult>>(),
  sync: vi.fn<(id: string) => Promise<ActionResult>>(),
  remove: vi.fn<(id: string) => Promise<ActionResult>>(),
}));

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
vi.mock('@/components/ui/states', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/app/(app)/dashboard/relationship/actions', () => ({
  toggleDateOnCalendarAction: actions.toggle,
  syncDateOnCalendarAction: actions.sync,
  removeRelationshipDateAction: actions.remove,
}));

const { RelationshipModule } = await import('@/components/modules/relationship-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const FAMILY = h.app.familyId;
const fail = { code: 'XX000', message: 'database unavailable' };
const failed = describeDbError(fail);
const notSaved = t('errors.thatChangeWasNotSaved');

const ADA = { id: 'member-1', display_name: 'Ada', role: 'parent', is_active: true, color: null, birthday: null, family_id: FAMILY };
const BO = { id: 'member-2', display_name: 'Bo', role: 'parent', is_active: true, color: null, birthday: null, family_id: FAMILY };
const owned = { family_id: FAMILY, created_by: 'user-1' };
const DEFAULTS = {
  relationship_dates: { ...owned, kind: 'anniversary', recurs_annually: true, reminder_days_before: 14, status: 'upcoming', calendar_event_id: null, location: null, member_id: null, notes: null },
  relationship_gift_ideas: { ...owned, status: 'idea', source: 'manual', url: null, price_cents: null, occasion: null, for_name: null, for_member_id: null, reason: null, wishlist_item_id: null },
  relationship_profile: { ...owned, partner_name: null, partner_member_id: null, interests: [], love_languages: [], gift_budget_cents: null, notes: null },
  wishlist_items: { ...owned, member_id: 'member-2', url: null, price: null, priority: 'medium', is_purchased: false, claimed_by: null },
};
// 2026-10-10 in the family's zone (UTC): 35 days before 14 November.
const ANNIVERSARY = { id: 'date-1', title: 'Our anniversary', event_date: '2020-11-14' };
const PROFILE = { id: 'profile-1', partner_name: 'Bo', partner_member_id: 'member-2', interests: ['hiking'], love_languages: ['quality time'], gift_budget_cents: 20000, notes: 'No wool' };

let db: ReturnType<typeof createInMemorySupabase>;
let faultOn: ((table: string, calls: FaultCall[]) => typeof fail | null) | null;
/** While set, every database call waits here: a write that is still in flight. */
let hold: Promise<void> | null;

/** The same database, whose answers wait at `hold`. */
function holdable<T extends object>(target: T): T {
  const wrap = (builder: object): object => {
    const proxy: object = new Proxy(builder, {
      get(object, key) {
        if (key === 'then') {
          return (resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) =>
            Promise.resolve(hold).then(() => object as PromiseLike<unknown>).then(resolve, reject);
        }
        const value = Reflect.get(object, key);
        if (typeof value !== 'function') return value;
        return (...args: unknown[]) => {
          const result = Reflect.apply(value, object, args);
          return result === object ? proxy : result;
        };
      },
    });
    return proxy;
  };
  return new Proxy(target, {
    get(object, key, receiver) {
      if (key !== 'from') return Reflect.get(object, key, receiver);
      return (table: string) => wrap((object as unknown as { from: (name: string) => object }).from(table));
    },
  });
}

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-10T15:00:00Z'));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase({ defaults: DEFAULTS });
  faultOn = null;
  hold = null;
  h.db = holdable(withFaults(db, (table, calls) => faultOn?.(table, calls) ?? null));
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.confirmAnswer = true; h.timeZone = 'UTC';
  h.app.members = [ADA, BO];
  h.app.selfMember = ADA;
  actions.toggle.mockReset(); actions.sync.mockReset(); actions.remove.mockReset();
  actions.toggle.mockResolvedValue({ ok: true, onCalendar: true });
  actions.sync.mockResolvedValue({ ok: true });
  actions.remove.mockResolvedValue({ ok: true });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const screen = () => render(h.hooks, createElement(RelationshipModule));
const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const dialogTitles = (tree: ReactNode) => dialogs(tree).map((node) => node.props['aria-label']);
const writes = (table: string) => h.calls.filter((call) => call.table === table && call.calls.some((c) => c === 'insert' || c === 'update' || c === 'delete'));
const row = (table: string, id: string) => db.table(table).find((r) => r.id === id);
const failing = (table: string, method: string) => (name: string, calls: FaultCall[]) =>
  (name === table && calls.some((c) => c.method === method) ? fail : null);

/** The control a Field wraps, found by the label the user reads. */
function field(tree: ReactNode, label: string): Node {
  const wrapper = nodes(tree).find((node) => node.type === 'label' && Array.isArray(node.props.children) && node.props.children[0] === label);
  if (!wrapper) throw new Error(`no field labelled ${label}`);
  const control = nodes(wrapper.props.children as ReactNode).find((node) => node.type === 'input' || node.type === 'select' || node.type === 'textarea');
  if (!control) throw new Error(`field ${label} holds no control`);
  return control;
}
const optionValues = (select: Node) => nodes(select.props.children as ReactNode).filter((node) => node.type === 'option').map((node) => node.props.value);
const optionLabels = (select: Node) => nodes(select.props.children as ReactNode).filter((node) => node.type === 'option').map((node) => text(node));

/** Type into (or pick from) the field under `label` of the open dialog, and read back what it now shows. */
function fill(label: string, value: string): Node {
  change(field(screen(), label), value);
  const after = field(screen(), label);
  expect(after.props.value).toBe(value);
  return after;
}

/** The open form's submit button: the one a click or Enter submits with. */
function submitButton(tree: ReactNode): Node {
  const buttons = nodes(form(tree).props.children as ReactNode).filter((node) => node.type === 'button' && node.props.type === 'submit');
  expect(buttons).toHaveLength(1);
  return buttons[0];
}

/** A date or gift card, by a text it shows. */
function card(tree: ReactNode, title: string): Node {
  const found = nodes(tree).find((node) => node.type === 'div' && typeof node.props.className === 'string'
    && node.props.className.includes('flex flex-col rounded-2xl') && has(node, title));
  if (!found) throw new Error(`no card showing ${title}`);
  return found;
}

/** Open a dialog from a control, and return the screen with it open. */
async function open(tree: ReactNode, name: string | RegExp): Promise<ReactNode> {
  await click(byName(tree, name, 'button'));
  return screen();
}

const checkbox = (tree: ReactNode) => {
  const found = nodes(form(tree)).find((node) => node.type === 'input' && node.props.type === 'checkbox');
  if (!found) throw new Error('no checkbox in the open form');
  return found;
};

/** Add a date through the dialog: the two required fields, then whatever the case is about. */
async function addDate(extra: () => void = () => {}): Promise<void> {
  await open(screen(), t('relationship.addDate'));
  fill(t('relationship.title'), 'Lisbon trip');
  fill(t('relationship.date'), '2026-10-12');
  extra();
  await submit(form(screen()));
}
const added = () => {
  const rows = db.table('relationship_dates');
  expect(rows).toHaveLength(1);
  return rows[0];
};

/** Add a gift idea through the dialog: the required title, then whatever the case is about. */
async function addGift(extra: () => void = () => {}): Promise<void> {
  await open(screen(), t('relationship.addIdea'));
  fill(t('relationship.gift'), 'Cabin weekend');
  extra();
  await submit(form(screen()));
}
const addedGift = () => {
  const rows = db.table('relationship_gift_ideas');
  expect(rows).toHaveLength(1);
  return rows[0];
};

/** Change one preference of the saved profile (seeded by the case before its first render) and save. */
async function savePreference(label: string, value: string): Promise<void> {
  await open(screen(), t('relationship.preferences'));
  fill(label, value);
  await submit(form(screen()));
  expect(h.toasts.error).toEqual([]);
  expect(h.toasts.success).toEqual([t('relationshipModule.preferencesSaved')]);
  deliver(h, 'relationship_profile');
}

const DIGEST_CONTEXT = { familyId: FAMILY, userId: 'user-1', memberId: 'member-1', partnerMemberId: 'member-2', partnerName: 'Bo' };
const DIGEST = {
  headline: 'Your anniversary is five weeks away',
  prompts: ['Book the table at Tasca now'],
  giftIdeas: [
    { title: 'Film camera', reason: 'Bo keeps borrowing yours', estimatedPrice: '$45.50' },
    { title: 'Handwritten letter', reason: '', estimatedPrice: null },
  ],
  giftHistory: {
    state: 'available', truncated: false, summary: 'Available recipient records: 1 given, 1 purchased.',
    records: [
      { id: 'rec-1', family_id: FAMILY, for_member_id: 'member-2', for_name: 'Bo', title: 'Vinyl record', status: 'given', source: 'manual', wishlist_item_id: null, sourceTable: 'relationship_gift_ideas', matchedBy: 'member_id' },
      { id: 'rec-2', family_id: FAMILY, for_member_id: null, for_name: 'Bo', title: 'Hiking boots', status: 'purchased', source: 'manual', wishlist_item_id: null, sourceTable: 'relationship_gift_ideas', matchedBy: 'name' },
    ],
  },
};
type Reply = { ok: boolean; json: () => Promise<unknown> };
function stubFetch() {
  const fetchMock = vi.fn<(url: string, init: { method: string; signal: AbortSignal }) => Promise<Reply>>();
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}
/** A screen showing the AI digest for Bo. */
async function withDigest(): Promise<ReactNode> {
  db.seed('relationship_profile', [PROFILE]);
  stubFetch().mockResolvedValue({ ok: true, json: async () => ({ digest: DIGEST, context: DIGEST_CONTEXT }) });
  await click(byName(screen(), t('relationship.aiSuggestions'), 'button'));
  return screen();
}

describe('the relationship helper', () => {
  describe('the header', () => {
    it('CONTROL-E5BF794958A0 Preferences opens the partner preferences dialog with what is saved', async () => {
      db.seed('relationship_profile', [PROFILE]);
      const tree = await open(screen(), t('relationship.preferences'));
      expect(dialogTitles(tree)).toEqual([t('relationship.partnerPreferences')]);
      expect(field(tree, t('relationship.partnersName')).props.value).toBe('Bo');
      expect(field(tree, t('relationship.linkToMember')).props.value).toBe('member-2');
      expect(field(tree, t('relationship.interestsCommaSeparated')).props.value).toBe('hiking');
      expect(field(tree, t('relationship.loveLanguagesCommaSeparated')).props.value).toBe('quality time');
      expect(field(tree, t('relationship.typicalGiftBudget')).props.value).toBe('200');
      expect(field(tree, t('relationship.notes')).props.value).toBe('No wool');
    });

    it('CONTROL-932D2D2815DF AI suggestions asks the AI once, is disabled while it answers, and shows the digest', async () => {
      db.seed('relationship_profile', [PROFILE]);
      const fetchMock = stubFetch();
      const answer = deferred<Reply>();
      fetchMock.mockReturnValue(answer.promise);
      const button = byName(screen(), t('relationship.aiSuggestions'), 'button');
      expect(button.props.disabled).toBe(false);

      const asking = click(button);
      await settle();
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock.mock.calls[0][0]).toBe('/api/ai/relationship');
      expect(fetchMock.mock.calls[0][1].method).toBe('POST');
      expect(fetchMock.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
      expect(byName(screen(), t('relationship.aiSuggestions'), 'button').props.disabled).toBe(true);
      expect(has(screen(), DIGEST.headline)).toBe(false);

      answer.resolve({ ok: true, json: async () => ({ digest: DIGEST, context: DIGEST_CONTEXT }) });
      await asking;
      const tree = screen();
      expect(byName(tree, t('relationship.aiSuggestions'), 'button').props.disabled).toBe(false);
      expect(has(tree, DIGEST.headline)).toBe(true);
      expect(has(tree, 'Book the table at Tasca now')).toBe(true);
      expect(has(tree, 'Film camera')).toBe(true);
      expect(has(tree, 'Bo keeps borrowing yours')).toBe(true);
      expect(has(tree, 'Handwritten letter')).toBe(true);
      expect(h.toasts.error).toEqual([]);
    });

    it('CONTROL-932D2D2815DF AI suggestions reports a refusal, an answer for another partner and a network failure, and shows no digest', async () => {
      db.seed('relationship_profile', [PROFILE]);
      const fetchMock = stubFetch();
      const ask = () => click(byName(screen(), t('relationship.aiSuggestions'), 'button'));

      fetchMock.mockResolvedValueOnce({ ok: false, json: async () => ({ error: 'Daily limit reached' }) });
      await ask();
      expect(h.toasts.error).toEqual(['Daily limit reached']);

      // Answered for the partner the profile named before it was changed.
      fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ digest: DIGEST, context: { ...DIGEST_CONTEXT, partnerName: 'Sam' } }) });
      await ask();
      expect(h.toasts.error).toEqual(['Daily limit reached', t('relationshipModule.householdOrPartnerContextChanged')]);

      fetchMock.mockRejectedValueOnce(new Error('offline'));
      await ask();
      expect(h.toasts.error).toEqual(['Daily limit reached', t('relationshipModule.householdOrPartnerContextChanged'), t('relationshipModule.networkProblemPleaseTryAgain')]);

      const tree = screen();
      expect(has(tree, DIGEST.headline)).toBe(false);
      expect(has(tree, 'Film camera')).toBe(false);
      expect(byName(tree, t('relationship.aiSuggestions'), 'button').props.disabled).toBe(false);
      expect(fetchMock).toHaveBeenCalledTimes(3);
    });
  });

  describe('the AI digest', () => {
    it('CONTROL-50FEB9216576 the recorded outcomes disclosure is named and lists each recorded gift with how it matched', async () => {
      const tree = await withDigest();
      expect(has(tree, t('relationship.recordedGiftHistory'))).toBe(true);
      expect(has(tree, DIGEST.giftHistory.summary)).toBe(true);
      const disclosures = nodes(tree).filter((node) => node.type === 'details');
      expect(disclosures).toHaveLength(1);
      const [summary, ...rest] = nodes(disclosures[0].props.children as ReactNode);
      expect(summary.type).toBe('summary');
      expect(text(summary)).toBe(t('relationship.viewRecordedOutcomes'));
      const items = rest.filter((node) => node.type === 'li').map((node) => text(node));
      expect(items).toEqual([
        'Vinyl record - Given for Bo - recipient ID match',
        'Hiking boots - Purchased for Bo - recorded name match',
      ]);
      expect(has(disclosures[0], t('relationshipModule.duplicateChecksUseWishlistIds'))).toBe(true);
    });

    it('CONTROL-F8CDFBBEB332 the save button on an AI idea adds it to the gift ideas as an AI idea for the partner', async () => {
      const tree = await withDigest();
      const save = allByName(tree, t('relationship.saveGiftIdea'), 'button');
      expect(save).toHaveLength(2);

      await click(save[0]);
      expect(addedGift()).toMatchObject({
        family_id: FAMILY, created_by: 'user-1', title: 'Film camera', reason: 'Bo keeps borrowing yours',
        price_cents: 4550, for_name: 'Bo', source: 'ai', status: 'idea',
      });
      expect(h.toasts.success).toEqual([t('relationshipModule.savedToGiftIdeas')]);

      // An idea with no price and no reason is saved with neither.
      await click(save[1]);
      expect(db.table('relationship_gift_ideas')[1]).toMatchObject({ title: 'Handwritten letter', reason: null, price_cents: null, source: 'ai' });

      deliver(h, 'relationship_gift_ideas');
      const listed = card(screen(), 'Bo keeps borrowing yours');
      expect(has(listed, 'Film camera')).toBe(true);
      expect(has(listed, '$45.50')).toBe(true);
      expect(has(listed, 'AI')).toBe(true);
      expect(has(listed, 'For Bo')).toBe(true);
    });

    it('CONTROL-F8CDFBBEB332 the save button on an AI idea reports a failed save and adds nothing', async () => {
      const tree = await withDigest();
      faultOn = failing('relationship_gift_ideas', 'insert');
      await click(allByName(tree, t('relationship.saveGiftIdea'), 'button')[0]);
      expect(h.toasts.error).toEqual([failed]);
      expect(h.toasts.success).toEqual([]);
      expect(db.table('relationship_gift_ideas')).toEqual([]);
    });
  });

  describe('the upcoming dates', () => {
    it('CONTROL-3166E0721659 Date night opens the add dialog as a one-off date night with a place, saved as planned', async () => {
      const tree = await open(screen(), t('relationship.dateNight'));
      expect(dialogTitles(tree)).toEqual([t('dialogTitle.addADate')]);
      expect(field(tree, t('relationship.type')).props.value).toBe('date_night');
      expect(checkbox(tree).props.checked).toBe(false);
      expect(field(tree, t('relationship.where')).props.value).toBe('');

      fill(t('relationship.title'), 'Tapas night');
      fill(t('relationship.date'), '2026-10-12');
      await submit(form(screen()));

      expect(added()).toMatchObject({ kind: 'date_night', title: 'Tapas night', event_date: '2026-10-12', recurs_annually: false, status: 'planned', family_id: FAMILY, created_by: 'user-1' });
      deliver(h, 'relationship_dates');
      const listed = card(screen(), 'Tapas night');
      expect(has(listed, t('relationshipModule.kind.dateNight'))).toBe(true);
      expect(has(listed, 'October 12, 2026')).toBe(true);
      expect(has(listed, 'in 2 days')).toBe(true);
    });

    it('CONTROL-08D9E9B16F9A Add date opens the add dialog as a yearly anniversary, and the saved date joins the list', async () => {
      db.seed('relationship_dates', [ANNIVERSARY]);
      const tree = await open(screen(), t('relationship.addDate'));
      expect(dialogTitles(tree)).toEqual([t('dialogTitle.addADate')]);
      expect(field(tree, t('relationship.type')).props.value).toBe('anniversary');
      expect(field(tree, t('relationship.title')).props.value).toBe('');
      expect(field(tree, t('relationship.remindMeDaysBefore')).props.value).toBe('14');
      expect(checkbox(tree).props.checked).toBe(true);

      fill(t('relationship.title'), 'First kiss');
      fill(t('relationship.date'), '2019-10-13');
      await submit(form(screen()));

      expect(db.table('relationship_dates')).toHaveLength(2);
      expect(db.table('relationship_dates')[1]).toMatchObject({ kind: 'anniversary', title: 'First kiss', event_date: '2019-10-13', recurs_annually: true, reminder_days_before: 14, status: 'upcoming' });
      expect(h.toasts.success).toEqual(['Date added']);
      expect(dialogs(screen())).toHaveLength(0);
      deliver(h, 'relationship_dates');
      const listed = card(screen(), 'First kiss');
      expect(has(listed, 'October 13, 2019 · 7th anniversary')).toBe(true);
      expect(has(listed, 'in 3 days')).toBe(true);
      // Soonest first: the new date is ahead of the November anniversary.
      const titles = text(screen());
      expect(at(titles, 'First kiss')).toBeLessThan(at(titles, 'Our anniversary'));
    });

    it('CONTROL-D8CE663304C8 Add your first date is offered when there are no dates and opens the add dialog', async () => {
      const empty = screen();
      expect(has(empty, t('relationship.noDatesYet'))).toBe(true);
      const tree = await open(empty, t('relationship.addYourFirstDate'));
      expect(dialogTitles(tree)).toEqual([t('dialogTitle.addADate')]);
      expect(field(tree, t('relationship.type')).props.value).toBe('anniversary');

      fill(t('relationship.title'), 'Wedding day');
      fill(t('relationship.date'), '2021-10-11');
      await submit(form(screen()));
      deliver(h, 'relationship_dates');

      const after = screen();
      expect(has(after, t('relationship.noDatesYet'))).toBe(false);
      expect(allByName(after, t('relationship.addYourFirstDate'), 'button')).toHaveLength(0);
      expect(has(card(after, 'Wedding day'), 'Tomorrow')).toBe(true);
    });

    it('CONTROL-2A31F5BAE647 the calendar button puts a date on the family calendar, takes it off again, and reports a failure', async () => {
      db.seed('relationship_dates', [ANNIVERSARY]);
      const off = byName(screen(), t('uiText.addToCalendar'), 'button');
      await click(off);
      expect(actions.toggle.mock.calls).toEqual([['date-1']]);
      expect(h.toasts.success).toEqual(['Added to your family calendar 📅']);

      // The action's own write, and the UPDATE event it produces.
      row('relationship_dates', 'date-1')!.calendar_event_id = 'event-1';
      deliver(h, 'relationship_dates');
      expect(allByName(screen(), t('uiText.addToCalendar'), 'button')).toHaveLength(0);
      const on = byName(screen(), t('uiText.removeFromCalendar'), 'button');

      actions.toggle.mockResolvedValueOnce({ ok: true, onCalendar: false });
      await click(on);
      expect(actions.toggle.mock.calls).toEqual([['date-1'], ['date-1']]);
      expect(h.toasts.success).toEqual(['Added to your family calendar 📅', 'Removed from calendar']);

      actions.toggle.mockResolvedValueOnce({ ok: false, error: 'The calendar is unavailable' });
      await click(on);
      expect(h.toasts.error).toEqual(['The calendar is unavailable']);
      expect(h.toasts.success).toHaveLength(2);
    });

    it('CONTROL-87A1304C1C65 the edit button opens that date in the edit dialog and saves the change to it', async () => {
      db.seed('relationship_dates', [
        { ...ANNIVERSARY, reminder_days_before: 30, notes: 'Table for two', member_id: 'member-2' },
        { id: 'date-2', title: 'Bo’s birthday', kind: 'birthday', event_date: '1990-12-01' },
      ]);
      const editing = await open(screen(), t('relationship.edit'));
      expect(dialogTitles(editing)).toEqual([t('dialogTitle.editDate')]);
      expect(field(editing, t('relationship.title')).props.value).toBe('Our anniversary');
      expect(field(editing, t('relationship.date')).props.value).toBe('2020-11-14');
      expect(field(editing, t('relationship.remindMeDaysBefore')).props.value).toBe('30');
      expect(field(editing, t('relationship.whoItsAboutOptional')).props.value).toBe('member-2');
      expect(field(editing, t('relationship.notes')).props.value).toBe('Table for two');
      expect(text(submitButton(editing))).toBe('Save changes');

      fill(t('relationship.title'), 'Wedding anniversary');
      await submit(form(screen()));

      expect(db.table('relationship_dates')).toHaveLength(2);
      expect(row('relationship_dates', 'date-1')).toMatchObject({ title: 'Wedding anniversary', event_date: '2020-11-14', reminder_days_before: 30, notes: 'Table for two', member_id: 'member-2' });
      expect(row('relationship_dates', 'date-2')).toMatchObject({ title: 'Bo’s birthday' });
      expect(h.toasts.success).toEqual(['Date updated']);
      // Not on the calendar, so there is no event to bring along.
      expect(actions.sync).not.toHaveBeenCalled();
      expect(dialogs(screen())).toHaveLength(0);
      deliver(h, 'relationship_dates');
      expect(has(screen(), 'Wedding anniversary')).toBe(true);
      expect(has(screen(), 'Our anniversary')).toBe(false);

      // The second card's edit button opens the second date.
      await click(allByName(screen(), t('relationship.edit'), 'button')[1]);
      expect(field(screen(), t('relationship.title')).props.value).toBe('Bo’s birthday');
      expect(field(screen(), t('relationship.type')).props.value).toBe('birthday');
    });

    it('CONTROL-32B388119576 the remove button asks first, removes the date through the server action, and reports a refusal', async () => {
      db.seed('relationship_dates', [ANNIVERSARY]);
      const remove = byName(screen(), t('relationship.remove'), 'button');

      h.confirmAnswer = false;
      await click(remove);
      expect(actions.remove).not.toHaveBeenCalled();
      expect(h.toasts.success).toEqual([]);

      h.confirmAnswer = true;
      actions.remove.mockResolvedValueOnce({ ok: false, error: 'That date could not be found' });
      await click(remove);
      expect(actions.remove.mock.calls).toEqual([['date-1']]);
      expect(h.toasts.error).toEqual(['That date could not be found']);
      expect(h.toasts.success).toEqual([]);

      await click(remove);
      expect(actions.remove.mock.calls).toEqual([['date-1'], ['date-1']]);
      expect(h.toasts.success).toEqual([t('relationshipModule.removed')]);
      expect(writes('relationship_dates')).toHaveLength(0);
    });

    it('a removed date leaves the screen at once, and a refused removal leaves it there', async () => {
      db.seed('relationship_dates', [ANNIVERSARY, { id: 'date-2', title: 'Bo’s birthday', kind: 'birthday', event_date: '1990-10-20' }]);
      const remove = byName(card(screen(), 'Our anniversary'), t('relationship.remove'), 'button');

      actions.remove.mockResolvedValueOnce({ ok: false, error: 'That date could not be found' });
      await click(remove);
      expect(has(screen(), 'Our anniversary')).toBe(true);

      // No realtime event follows a DELETE on this table: nothing is delivered.
      await click(remove);
      expect(h.toasts.success).toEqual([t('relationshipModule.removed')]);
      expect(has(screen(), 'Our anniversary')).toBe(false);
      expect(has(screen(), 'Bo’s birthday')).toBe(true);
    });
  });

  describe('the date dialog', () => {
    it('CONTROL-974244544C37 the date dialog closes from its own close control without saving', async () => {
      const tree = await open(screen(), t('relationship.addDate'));
      expect(dialogs(tree)).toHaveLength(1);
      fill(t('relationship.title'), 'Never saved');
      (dialogs(screen())[0].props.onClose as () => void)();
      expect(dialogs(screen())).toHaveLength(0);
      expect(db.table('relationship_dates')).toEqual([]);
      expect(writes('relationship_dates')).toHaveLength(0);
    });

    it('CONTROL-4F31443D234A submitting the date form needs a title and a day, and reports a failed or refused save with the dialog still open', async () => {
      db.seed('relationship_dates', [ANNIVERSARY]);
      await open(screen(), t('relationship.addDate'));
      await submit(form(screen()));
      expect(h.toasts.error).toEqual([t('relationshipModule.giveThisDateAName')]);
      fill(t('relationship.title'), '   ');
      await submit(form(screen()));
      expect(h.toasts.error).toEqual([t('relationshipModule.giveThisDateAName'), t('relationshipModule.giveThisDateAName')]);
      fill(t('relationship.title'), 'Lisbon trip');
      await submit(form(screen()));
      expect(h.toasts.error).toHaveLength(3);
      expect(h.toasts.error[2]).toBe(t('relationshipModule.pickADate'));
      expect(writes('relationship_dates')).toHaveLength(0);

      fill(t('relationship.date'), '2026-10-12');
      faultOn = failing('relationship_dates', 'insert');
      await submit(form(screen()));
      expect(h.toasts.error[3]).toBe(failed);
      expect(db.table('relationship_dates')).toHaveLength(1);
      expect(dialogTitles(screen())).toEqual([t('dialogTitle.addADate')]);
      expect(submitButton(screen()).props.disabled).toBe(false);
      faultOn = null;
      (dialogs(screen())[0].props.onClose as () => void)();

      // An update that matched no row (RLS, or the date is gone) is not "updated".
      await open(screen(), t('relationship.edit'));
      fill(t('relationship.title'), 'Renamed');
      db.replace('relationship_dates', []);
      await submit(form(screen()));
      expect(h.toasts.error[4]).toBe(notSaved);
      expect(h.toasts.success).toEqual([]);
      expect(dialogTitles(screen())).toEqual([t('dialogTitle.editDate')]);
    });

    it('CONTROL-4F31443D234A saving an edited date that is on the calendar brings its event along, and a failed sync is reported', async () => {
      db.seed('relationship_dates', [{ ...ANNIVERSARY, calendar_event_id: 'event-1' }]);
      await open(screen(), t('relationship.edit'));
      fill(t('relationship.date'), '2020-11-21');
      actions.sync.mockResolvedValueOnce({ ok: false, error: 'The calendar event did not move' });
      await submit(form(screen()));
      expect(actions.sync.mock.calls).toEqual([['date-1']]);
      expect(h.toasts.error).toEqual(['The calendar event did not move']);
      expect(h.toasts.success).toEqual([]);
      expect(dialogTitles(screen())).toEqual([t('dialogTitle.editDate')]);

      await submit(form(screen()));
      expect(actions.sync.mock.calls).toEqual([['date-1'], ['date-1']]);
      expect(h.toasts.success).toEqual(['Date updated']);
      expect(dialogs(screen())).toHaveLength(0);
      deliver(h, 'relationship_dates');
      expect(has(screen(), 'November 21, 2020')).toBe(true);
    });

    it('CONTROL-8F2FDF2CF2BA the Type select offers every kind, switches the yearly default and the place field with it, and saves the kind', async () => {
      const tree = await open(screen(), t('relationship.addDate'));
      const type = field(tree, t('relationship.type'));
      expect(type.type).toBe('select');
      expect(optionValues(type)).toEqual(['anniversary', 'birthday', 'first_date', 'date_night', 'milestone', 'custom']);
      expect(optionLabels(type)).toEqual(['Anniversary', 'Birthday', 'First date', 'Date night', 'Milestone', 'Date']);
      expect(nodes(tree).some((node) => node.props.placeholder === t('relationship.restaurantMovie'))).toBe(false);

      fill(t('relationship.type'), 'date_night');
      expect(checkbox(screen()).props.checked).toBe(false);
      expect(field(screen(), t('relationship.where')).props.placeholder).toBe(t('relationship.restaurantMovie'));

      fill(t('relationship.type'), 'birthday');
      expect(checkbox(screen()).props.checked).toBe(true);
      expect(nodes(screen()).some((node) => node.props.placeholder === t('relationship.restaurantMovie'))).toBe(false);

      fill(t('relationship.title'), 'Bo’s birthday');
      fill(t('relationship.date'), '1990-10-12');
      await submit(form(screen()));
      expect(added()).toMatchObject({ kind: 'birthday', recurs_annually: true });
      deliver(h, 'relationship_dates');
      const listed = card(screen(), 'Bo’s birthday');
      expect(has(listed, t('relationshipModule.kind.birthday'))).toBe(true);
      expect(has(listed, 'October 12, 1990 · turns 36')).toBe(true);
    });

    it('CONTROL-D14190EE4116 the Title field is required, is trimmed, and names the date on its card', async () => {
      const tree = await open(screen(), t('relationship.addDate'));
      const title = field(tree, t('relationship.title'));
      expect(title.type).toBe('input');
      expect(title.props.placeholder).toBe(t('relationship.eGOurAnniversary'));
      fill(t('relationship.title'), '  Lisbon trip  ');
      fill(t('relationship.date'), '2026-10-12');
      await submit(form(screen()));
      expect(added().title).toBe('Lisbon trip');
      deliver(h, 'relationship_dates');
      expect(has(card(screen(), 'Lisbon trip'), 'October 12, 2026')).toBe(true);
    });

    it('CONTROL-EC32E69105A9 the Date field is a date input whose day is saved and counted down to on the card', async () => {
      const tree = await open(screen(), t('relationship.addDate'));
      expect(field(tree, t('relationship.date')).props.type).toBe('date');
      fill(t('relationship.title'), 'Concert');
      fill(t('relationship.date'), '2026-10-24');
      await submit(form(screen()));
      expect(added().event_date).toBe('2026-10-24');
      deliver(h, 'relationship_dates');
      const listed = card(screen(), 'Concert');
      expect(has(listed, 'October 24, 2026')).toBe(true);
      expect(has(listed, 'in 2 weeks')).toBe(true);
    });

    it('CONTROL-EC5F848A2855 the reminder field is a 0–365 number that is saved and marks the card due inside its window', async () => {
      const tree = await open(screen(), t('relationship.addDate'));
      expect(field(tree, t('relationship.remindMeDaysBefore')).props).toMatchObject({ type: 'number', min: 0, max: 365, value: '14' });
      (dialogs(tree)[0].props.onClose as () => void)();

      // Two days out with a one-day reminder: saved as 1, and not yet due.
      await addDate(() => { fill(t('relationship.remindMeDaysBefore'), '1'); });
      expect(added().reminder_days_before).toBe(1);
      deliver(h, 'relationship_dates');
      expect(card(screen(), 'Lisbon trip').props.className).not.toContain('border-brand/40');

      // Widened to three days through the edit dialog: now inside the window.
      await open(screen(), t('relationship.edit'));
      expect(field(screen(), t('relationship.remindMeDaysBefore')).props.value).toBe('1');
      fill(t('relationship.remindMeDaysBefore'), '3');
      await submit(form(screen()));
      expect(added().reminder_days_before).toBe(3);
      deliver(h, 'relationship_dates');
      expect(card(screen(), 'Lisbon trip').props.className).toContain('border-brand/40');

      // Out of range is held to the column's range; emptied falls back to two weeks.
      await open(screen(), t('relationship.edit'));
      fill(t('relationship.remindMeDaysBefore'), '900');
      await submit(form(screen()));
      expect(added().reminder_days_before).toBe(365);
      await open(screen(), t('relationship.edit'));
      fill(t('relationship.remindMeDaysBefore'), '');
      await submit(form(screen()));
      expect(added().reminder_days_before).toBe(14);
    });

    it('CONTROL-57141E1394E8 CONTROL-0C7719F6FF25 the Repeats every year checkbox is named by its label and decides whether the date recurs', async () => {
      db.seed('relationship_dates', [{ id: 'date-9', title: 'First trip', event_date: '2021-10-13' }]);
      const toggle = (checked: boolean) => {
        (checkbox(screen()).props.onChange as (event: unknown) => void)({ target: { checked } });
        expect(checkbox(screen()).props.checked).toBe(checked);
      };
      const tree = await open(screen(), t('relationship.addDate'));
      const box = checkbox(tree);
      expect(box.props.checked).toBe(true);
      const label = nodes(form(tree)).find((node) => node.type === 'label' && nodes(node.props.children as ReactNode).includes(box));
      expect(text(label).trim()).toBe(t('relationship.repeatsEveryYear'));

      // Unticked: a one-off.
      toggle(false);
      fill(t('relationship.title'), 'Lisbon trip');
      fill(t('relationship.date'), '2026-10-12');
      await submit(form(screen()));
      expect(row('relationship_dates', 'date-9')).toMatchObject({ recurs_annually: true });
      expect(db.table('relationship_dates')[1]).toMatchObject({ title: 'Lisbon trip', recurs_annually: false });

      // Unticked on a yearly date whose first day has passed: it stops coming round.
      expect(has(card(screen(), 'First trip'), 'October 13, 2021 · 5th anniversary')).toBe(true);
      await open(screen(), t('relationship.edit'));
      expect(field(screen(), t('relationship.title')).props.value).toBe('First trip');
      toggle(false);
      await submit(form(screen()));
      expect(row('relationship_dates', 'date-9')).toMatchObject({ recurs_annually: false, event_date: '2021-10-13' });
      deliver(h, 'relationship_dates');
      expect(has(screen(), 'First trip')).toBe(false);
      expect(has(screen(), 'Lisbon trip')).toBe(true);

      // Ticked on a date night, which starts as a one-off: it comes round every year.
      await open(screen(), t('relationship.dateNight'));
      expect(checkbox(screen()).props.checked).toBe(false);
      toggle(true);
      fill(t('relationship.title'), 'Old haunt');
      fill(t('relationship.date'), '2021-10-11');
      await submit(form(screen()));
      expect(db.table('relationship_dates')[2]).toMatchObject({ title: 'Old haunt', kind: 'date_night', recurs_annually: true });
      deliver(h, 'relationship_dates');
      expect(has(card(screen(), 'Old haunt'), 'October 11, 2021 · 5th year')).toBe(true);
    });

    it('CONTROL-E9BD7DDD690F the Where field of a date night is saved trimmed and shown on the card', async () => {
      await open(screen(), t('relationship.dateNight'));
      const where = field(screen(), t('relationship.where'));
      expect(where.type).toBe('input');
      fill(t('relationship.title'), 'Tapas night');
      fill(t('relationship.date'), '2026-10-12');
      fill(t('relationship.where'), ' Tasca do Chico ');
      await submit(form(screen()));
      expect(added().location).toBe('Tasca do Chico');
      deliver(h, 'relationship_dates');
      expect(has(card(screen(), 'Tapas night'), 'Tasca do Chico')).toBe(true);
    });

    it('CONTROL-36A5734039E3 the Who it’s about select lists the family and saves the member picked', async () => {
      const tree = await open(screen(), t('relationship.addDate'));
      const who = field(tree, t('relationship.whoItsAboutOptional'));
      expect(who.type).toBe('select');
      expect(who.props.value).toBe('');
      expect(optionValues(who)).toEqual(['', 'member-1', 'member-2']);
      expect(optionLabels(who)).toEqual(['—', 'Ada', 'Bo']);
      (dialogs(tree)[0].props.onClose as () => void)();

      await addDate(() => { fill(t('relationship.whoItsAboutOptional'), 'member-2'); });
      expect(added().member_id).toBe('member-2');
      deliver(h, 'relationship_dates');
      const editing = await open(screen(), t('relationship.edit'));
      expect(field(editing, t('relationship.whoItsAboutOptional')).props.value).toBe('member-2');

      // Cleared again, nobody is recorded.
      fill(t('relationship.whoItsAboutOptional'), '');
      await submit(form(screen()));
      expect(added().member_id).toBeNull();
    });

    it('CONTROL-891E9F464511 the Notes field of a date is saved trimmed and comes back in the edit dialog', async () => {
      const tree = await open(screen(), t('relationship.addDate'));
      const notes = field(tree, t('relationship.notes'));
      expect(notes.type).toBe('textarea');
      expect(notes.props.placeholder).toBe(t('relationship.ideasReservationsAnythingToRemember'));
      (dialogs(tree)[0].props.onClose as () => void)();

      await addDate(() => { fill(t('relationship.notes'), '  Book the 8pm table  '); });
      expect(added().notes).toBe('Book the 8pm table');
      deliver(h, 'relationship_dates');
      const editing = await open(screen(), t('relationship.edit'));
      expect(field(editing, t('relationship.notes')).props.value).toBe('Book the 8pm table');
    });

    it('CONTROL-358677E0D370 Cancel in the date dialog closes it without saving, and the next dialog starts blank', async () => {
      const tree = await open(screen(), t('relationship.addDate'));
      fill(t('relationship.title'), 'Never saved');
      const cancel = byName(tree, t('relationship.cancel'), 'button');
      expect(cancel.props.type).toBe('button');
      await click(cancel);
      expect(dialogs(screen())).toHaveLength(0);
      expect(db.table('relationship_dates')).toEqual([]);
      expect(writes('relationship_dates')).toHaveLength(0);
      const again = await open(screen(), t('relationship.addDate'));
      expect(field(again, t('relationship.title')).props.value).toBe('');
    });

    it('CONTROL-B685DEE28665 the date dialog’s submit button is the form’s submit, reads Saving… and is disabled while the save runs', async () => {
      const tree = await open(screen(), t('relationship.addDate'));
      const button = submitButton(tree);
      expect(text(button)).toBe('Add date');
      expect(button.props.disabled).toBe(false);
      fill(t('relationship.title'), 'Lisbon trip');
      fill(t('relationship.date'), '2026-10-12');

      const gate = deferred();
      hold = gate.promise;
      const saving = submit(form(screen()));
      await settle();
      const busy = submitButton(screen());
      expect(busy.props.disabled).toBe(true);
      expect(text(busy)).toBe('Saving…');
      expect(db.table('relationship_dates')).toEqual([]);

      gate.resolve();
      hold = null;
      await saving;
      expect(added()).toMatchObject({ title: 'Lisbon trip', event_date: '2026-10-12' });
      expect(h.toasts.success).toEqual(['Date added']);
      expect(dialogs(screen())).toHaveLength(0);
      // Re-opened, the button is ready again.
      const again = submitButton(await open(screen(), t('relationship.addDate')));
      expect(again.props.disabled).toBe(false);
      expect(text(again)).toBe('Add date');
    });
  });

  describe('the gift ideas', () => {
    const gifts = () => db.seed('relationship_gift_ideas', [
      { id: 'gift-1', title: 'Film camera', status: 'idea', price_cents: 4550, for_name: 'Bo', occasion: 'Anniversary', reason: 'Loves analog', url: 'https://shop.example/camera' },
      { id: 'gift-2', title: 'Spa day', status: 'purchased', price_cents: 12000, source: 'ai' },
    ]);
    const wishes = () => {
      db.seed('relationship_profile', [PROFILE]);
      db.seed('wishlist_items', [
        { id: 'wish-1', title: 'Record player', price: 120, priority: 'high', url: 'https://shop.example/player' },
        { id: 'wish-2', title: 'Wool socks', price: 9.5, priority: 'low' },
        { id: 'wish-3', title: 'Already claimed', price: 5, priority: 'high', claimed_by: 'member-1' },
        { id: 'wish-4', title: 'Ada’s own wish', member_id: 'member-1', price: 5, priority: 'high' },
      ]);
    };

    it('CONTROL-D43825A918BE From wishlist is offered once a partner with open wishes is linked, and opens their wish list', async () => {
      db.seed('wishlist_items', [{ id: 'wish-1', title: 'Record player', price: 120, priority: 'high' }]);
      expect(allByName(screen(), t('relationship.fromWishlist'), 'button')).toHaveLength(0);

      wishes();
      deliver(h, 'relationship_profile', 'wishlist_items');
      const tree = await open(screen(), t('relationship.fromWishlist'));
      expect(dialogTitles(tree)).toEqual([t('relationship.addFromWishlistOf', { name: 'Bo' })]);
      const dialog = dialogs(tree)[0];
      // Highest priority first; never a claimed wish or one of the viewer's own.
      expect(has(dialog, 'Record player')).toBe(true);
      expect(has(dialog, '$120 · high priority')).toBe(true);
      expect(has(dialog, 'Wool socks')).toBe(true);
      expect(has(dialog, '$9.50 · low priority')).toBe(true);
      expect(at(text(dialog), 'Record player')).toBeLessThan(at(text(dialog), 'Wool socks'));
      expect(has(dialog, 'Already claimed')).toBe(false);
      expect(has(dialog, 'Ada’s own wish')).toBe(false);
    });

    it('CONTROL-A6BC93D33532 Add idea opens the add dialog for the partner, and the saved idea joins the list', async () => {
      db.seed('relationship_profile', [PROFILE]);
      gifts();
      const tree = await open(screen(), t('relationship.addIdea'));
      expect(dialogTitles(tree)).toEqual([t('dialogTitle.addAGiftIdea')]);
      expect(field(tree, t('relationship.gift')).props.value).toBe('');
      expect(field(tree, 'For').props.value).toBe('Bo');

      fill(t('relationship.gift'), 'Cabin weekend');
      await submit(form(screen()));

      expect(db.table('relationship_gift_ideas')).toHaveLength(3);
      expect(db.table('relationship_gift_ideas')[2]).toMatchObject({ title: 'Cabin weekend', for_name: 'Bo', status: 'idea', source: 'manual', family_id: FAMILY, created_by: 'user-1', price_cents: null, url: null });
      expect(h.toasts.success).toEqual(['Gift idea saved']);
      expect(dialogs(screen())).toHaveLength(0);
      deliver(h, 'relationship_gift_ideas');
      expect(has(card(screen(), 'Cabin weekend'), 'For Bo')).toBe(true);
    });

    it('CONTROL-31848134482B Add a gift idea is offered when there are no ideas and opens the add dialog', async () => {
      const empty = screen();
      expect(has(empty, t('relationship.noGiftIdeasYet'))).toBe(true);
      expect(has(empty, t('relationship.ideasHint'))).toBe(true);
      const tree = await open(empty, t('relationship.addAGiftIdea'));
      expect(dialogTitles(tree)).toEqual([t('dialogTitle.addAGiftIdea')]);
      // No partner is known yet, so the idea is for nobody in particular.
      expect(field(tree, 'For').props.value).toBe('');

      fill(t('relationship.gift'), 'Cabin weekend');
      await submit(form(screen()));
      expect(addedGift()).toMatchObject({ title: 'Cabin weekend', for_name: null });
      deliver(h, 'relationship_gift_ideas');
      const after = screen();
      expect(has(after, t('relationship.noGiftIdeasYet'))).toBe(false);
      expect(allByName(after, t('relationship.addAGiftIdea'), 'button')).toHaveLength(0);
      expect(has(after, 'Cabin weekend')).toBe(true);
    });

    it('CONTROL-6828B9E3AD3F the status filter buttons narrow the list to one status, say so when it is empty, and All restores it', async () => {
      gifts();
      const all = screen();
      expect(has(all, 'Film camera')).toBe(true);
      expect(has(all, 'Spa day')).toBe(true);
      expect(has(all, '1 to buy · $45.50 to go · 1 done')).toBe(true);
      const names = ['All', '💡 Idea', '🔖 Saved', '📦 Ordered', '✅ Purchased', '🎁 Given'];
      const filters = nodes(all).filter((node) => node.type === 'button' && typeof node.props.className === 'string' && node.props.className.includes('rounded-full'));
      expect(filters.map((node) => text(node))).toEqual(names);
      expect(filters.map((node) => (node.props.className as string).includes('border-brand '))).toEqual([true, false, false, false, false, false]);

      await click(byName(all, '✅ Purchased', 'button'));
      const purchased = screen();
      expect(has(purchased, 'Spa day')).toBe(true);
      expect(has(purchased, 'Film camera')).toBe(false);
      expect((byName(purchased, '✅ Purchased', 'button').props.className as string)).toContain('border-brand ');
      expect((byName(purchased, 'All', 'button').props.className as string)).not.toContain('border-brand ');
      // The totals stay the whole list's.
      expect(has(purchased, '1 to buy · $45.50 to go · 1 done')).toBe(true);

      await click(byName(purchased, '💡 Idea', 'button'));
      expect(has(screen(), 'Film camera')).toBe(true);
      expect(has(screen(), 'Spa day')).toBe(false);

      await click(byName(screen(), '🔖 Saved', 'button'));
      const none = screen();
      expect(has(none, t('relationship.noGiftsInThisStatus'))).toBe(true);
      expect(has(none, 'Film camera')).toBe(false);
      expect(has(none, 'Spa day')).toBe(false);

      await click(byName(none, 'All', 'button'));
      const back = screen();
      expect(has(back, 'Film camera')).toBe(true);
      expect(has(back, 'Spa day')).toBe(true);
      expect(has(back, t('relationship.noGiftsInThisStatus'))).toBe(false);
    });

    it('CONTROL-516ED2240B27 the edit button opens that gift in the edit dialog and saves the change to it', async () => {
      gifts();
      const editing = await open(screen(), t('relationship.edit'));
      expect(dialogTitles(editing)).toEqual([t('dialogTitle.editGiftIdea')]);
      expect(field(editing, t('relationship.gift')).props.value).toBe('Film camera');
      expect(field(editing, t('relationship.link')).props.value).toBe('https://shop.example/camera');
      expect(field(editing, t('relationship.approxPrice')).props.value).toBe('45.5');
      expect(field(editing, 'For').props.value).toBe('Bo');
      expect(field(editing, t('relationship.occasion')).props.value).toBe('Anniversary');
      expect(field(editing, t('relationship.notes')).props.value).toBe('Loves analog');
      expect(text(submitButton(editing))).toBe('Save changes');

      fill(t('relationship.gift'), 'Rangefinder camera');
      await submit(form(screen()));

      expect(db.table('relationship_gift_ideas')).toHaveLength(2);
      expect(row('relationship_gift_ideas', 'gift-1')).toMatchObject({ title: 'Rangefinder camera', price_cents: 4550, url: 'https://shop.example/camera', for_name: 'Bo', occasion: 'Anniversary', reason: 'Loves analog', status: 'idea' });
      expect(row('relationship_gift_ideas', 'gift-2')).toMatchObject({ title: 'Spa day' });
      expect(h.toasts.success).toEqual(['Gift updated']);
      expect(dialogs(screen())).toHaveLength(0);
      deliver(h, 'relationship_gift_ideas');
      expect(has(screen(), 'Rangefinder camera')).toBe(true);
      expect(has(screen(), 'Film camera')).toBe(false);

      // The second card's edit button opens the second gift.
      await click(allByName(screen(), t('relationship.edit'), 'button')[1]);
      expect(field(screen(), t('relationship.gift')).props.value).toBe('Spa day');
      expect(field(screen(), t('relationship.approxPrice')).props.value).toBe('120');
    });

    it('CONTROL-719F631CC6BD the remove button deletes that gift idea, and reports a failed or refused delete', async () => {
      gifts();
      const [first] = allByName(screen(), t('relationship.remove'), 'button');

      faultOn = failing('relationship_gift_ideas', 'delete');
      await click(first);
      expect(h.toasts.error).toEqual([failed]);
      expect(db.table('relationship_gift_ideas')).toHaveLength(2);
      faultOn = null;

      // A failed delete leaves the card where it was.
      expect(has(screen(), 'Film camera')).toBe(true);
      await click(first);
      expect(db.table('relationship_gift_ideas').map((r) => r.id)).toEqual(['gift-2']);
      expect(h.toasts.success).toEqual([t('relationshipModule.removed')]);
      // No realtime event follows a DELETE on this table: the confirmed delete
      // itself takes the card off the screen, and only that card.
      expect(has(screen(), 'Film camera')).toBe(false);
      expect(has(screen(), 'Spa day')).toBe(true);

      // Already gone (or refused by RLS): not "Removed" a second time.
      await click(first);
      expect(h.toasts.error).toEqual([failed, notSaved]);
      expect(h.toasts.success).toHaveLength(1);
    });

    it('a gift card shows who it is for and the occasion, each whenever it is set', () => {
      db.seed('relationship_gift_ideas', [
        { id: 'gift-1', title: 'Film camera', for_name: 'Bo', occasion: 'Anniversary' },
        { id: 'gift-2', title: 'Spa day', occasion: 'Tenth anniversary' },
        { id: 'gift-3', title: 'Cabin weekend', for_name: 'Sam' },
        { id: 'gift-4', title: 'Mystery box' },
      ]);
      const line = (title: string) => nodes(card(screen(), title))
        .filter((node) => node.type === 'p' && String(node.props.className).includes('text-xs text-muted')).map((node) => text(node));
      expect(line('Film camera')).toEqual(['For Bo · Anniversary']);
      expect(line('Spa day')).toEqual(['Tenth anniversary']);
      expect(line('Cabin weekend')).toEqual(['For Sam']);
      expect(line('Mystery box')).toEqual([]);
    });

    it('CONTROL-F40BA04ED950 CONTROL-A315E81EF4C9 the View link opens a gift’s safe web address in a new tab and carries no address for an unsafe one', () => {
      db.seed('relationship_gift_ideas', [
        { id: 'gift-1', title: 'Film camera', url: 'https://shop.example/camera' },
        { id: 'gift-2', title: 'Sketchy', url: 'javascript:alert(1)' },
        { id: 'gift-3', title: 'No link' },
      ]);
      const links = nodes(screen()).filter((node) => node.type === 'a');
      expect(links).toHaveLength(2);
      const [safe, unsafe] = links;
      expect(safe.props).toMatchObject({ href: 'https://shop.example/camera', target: '_blank', rel: 'noopener noreferrer' });
      // The ExternalLink icon is decoration beside the link's own text.
      expect(text(safe).trim()).toBe(t('relationship.view'));
      expect(unsafe.props.href).toBeUndefined();
      expect(nodes(card(screen(), 'No link')).some((node) => node.type === 'a')).toBe(false);
    });

    it('CONTROL-9116FA59F1A3 the Gift status select moves a gift to the status picked and reports a failed or refused change', async () => {
      gifts();
      const select = byName(card(screen(), 'Film camera'), t('relationship.giftStatus'), 'select');
      expect(select.props.value).toBe('idea');
      expect(optionValues(select)).toEqual(['idea', 'saved', 'ordered', 'purchased', 'given']);
      expect(optionLabels(select)).toEqual(['💡 Idea', '🔖 Saved', '📦 Ordered', '✅ Purchased', '🎁 Given']);

      change(select, 'ordered');
      await settle();
      expect(row('relationship_gift_ideas', 'gift-1')).toMatchObject({ status: 'ordered', title: 'Film camera' });
      expect(row('relationship_gift_ideas', 'gift-2')).toMatchObject({ status: 'purchased' });
      expect(h.toasts.error).toEqual([]);
      deliver(h, 'relationship_gift_ideas');
      expect(byName(card(screen(), 'Film camera'), t('relationship.giftStatus'), 'select').props.value).toBe('ordered');
      expect(has(screen(), '1 to buy · $45.50 to go · 1 done')).toBe(true);

      // Given is done: it leaves the shopping total and is ticked on its card.
      change(byName(card(screen(), 'Film camera'), t('relationship.giftStatus'), 'select'), 'given');
      await settle();
      expect(row('relationship_gift_ideas', 'gift-1')).toMatchObject({ status: 'given' });
      deliver(h, 'relationship_gift_ideas');
      expect(has(screen(), '0 to buy · 2 done')).toBe(true);
      expect(nodes(card(screen(), 'Film camera')).some((node) => node.type === 'span' && text(node) === '🎁 Given')).toBe(true);

      faultOn = failing('relationship_gift_ideas', 'update');
      change(byName(card(screen(), 'Spa day'), t('relationship.giftStatus'), 'select'), 'saved');
      await settle();
      expect(h.toasts.error).toEqual([failed]);
      expect(row('relationship_gift_ideas', 'gift-2')).toMatchObject({ status: 'purchased' });
      faultOn = null;

      const stale = byName(card(screen(), 'Spa day'), t('relationship.giftStatus'), 'select');
      db.replace('relationship_gift_ideas', []);
      change(stale, 'saved');
      await settle();
      expect(h.toasts.error).toEqual([failed, notSaved]);
    });

    describe('the wish list dialog', () => {
      it('CONTROL-87B6EF294288 the wish list dialog closes from its own close control', async () => {
        wishes();
        const tree = await open(screen(), t('relationship.fromWishlist'));
        expect(dialogs(tree)).toHaveLength(1);
        (dialogs(tree)[0].props.onClose as () => void)();
        expect(dialogs(screen())).toHaveLength(0);
        expect(db.table('relationship_gift_ideas')).toEqual([]);
      });

      it('CONTROL-26C0EF50D3EF Add on a wish saves it as a gift idea for the partner and then reads Added', async () => {
        wishes();
        const tree = await open(screen(), t('relationship.fromWishlist'));
        const add = allByName(dialogs(tree)[0], 'Add', 'button');
        expect(add).toHaveLength(2);
        expect(add.map((node) => node.props.disabled)).toEqual([false, false]);

        await click(add[0]);
        expect(addedGift()).toMatchObject({
          family_id: FAMILY, created_by: 'user-1', title: 'Record player', url: 'https://shop.example/player',
          for_name: 'Bo', price_cents: 12000, source: 'wishlist', wishlist_item_id: 'wish-1', status: 'idea',
        });
        expect(h.toasts.success).toEqual([t('modules.addedToGiftIdeas', { title: 'Record player' })]);

        deliver(h, 'relationship_gift_ideas');
        const after = screen();
        const dialog = dialogs(after)[0];
        const done = byName(dialog, t('relationship.added'), 'button');
        expect(done.props.disabled).toBe(true);
        expect(allByName(dialog, 'Add', 'button')).toHaveLength(1);
        const listed = card(after, 'Record player');
        expect(has(listed, t('relationship.wishlist'))).toBe(true);
        expect(has(listed, '$120')).toBe(true);
        expect(has(listed, 'For Bo')).toBe(true);
      });

      it('CONTROL-26C0EF50D3EF Add on a wish reports a failed save and adds nothing', async () => {
        wishes();
        const tree = await open(screen(), t('relationship.fromWishlist'));
        faultOn = failing('relationship_gift_ideas', 'insert');
        await click(allByName(dialogs(tree)[0], 'Add', 'button')[1]);
        expect(h.toasts.error).toEqual([failed]);
        expect(h.toasts.success).toEqual([]);
        expect(db.table('relationship_gift_ideas')).toEqual([]);
        expect(allByName(dialogs(screen())[0], 'Add', 'button')).toHaveLength(2);
      });
    });
  });

  describe('the gift dialog', () => {
    it('CONTROL-DF8FCA4B690E the gift dialog closes from its own close control without saving', async () => {
      const tree = await open(screen(), t('relationship.addIdea'));
      expect(dialogs(tree)).toHaveLength(1);
      fill(t('relationship.gift'), 'Never saved');
      (dialogs(screen())[0].props.onClose as () => void)();
      expect(dialogs(screen())).toHaveLength(0);
      expect(db.table('relationship_gift_ideas')).toEqual([]);
      expect(writes('relationship_gift_ideas')).toHaveLength(0);
    });

    it('CONTROL-33F631C8A240 submitting the gift form needs a title, and reports a failed or refused save with the dialog still open', async () => {
      db.seed('relationship_gift_ideas', [{ id: 'gift-1', title: 'Film camera' }]);
      await open(screen(), t('relationship.addIdea'));
      await submit(form(screen()));
      fill(t('relationship.gift'), '   ');
      await submit(form(screen()));
      expect(h.toasts.error).toEqual([t('relationshipModule.whatSTheGift'), t('relationshipModule.whatSTheGift')]);
      expect(writes('relationship_gift_ideas')).toHaveLength(0);

      fill(t('relationship.gift'), 'Cabin weekend');
      faultOn = failing('relationship_gift_ideas', 'insert');
      await submit(form(screen()));
      expect(h.toasts.error[2]).toBe(failed);
      expect(db.table('relationship_gift_ideas')).toHaveLength(1);
      expect(dialogTitles(screen())).toEqual([t('dialogTitle.addAGiftIdea')]);
      expect(submitButton(screen()).props.disabled).toBe(false);
      faultOn = null;
      (dialogs(screen())[0].props.onClose as () => void)();

      // An update that matched no row (RLS, or the gift is gone) is not "updated".
      await open(screen(), t('relationship.edit'));
      fill(t('relationship.gift'), 'Renamed');
      db.replace('relationship_gift_ideas', []);
      await submit(form(screen()));
      expect(h.toasts.error[3]).toBe(notSaved);
      expect(h.toasts.success).toEqual([]);
      expect(dialogTitles(screen())).toEqual([t('dialogTitle.editGiftIdea')]);
    });

    it('CONTROL-7FBD3142B1AD the Gift field is required, is trimmed, and names the idea on its card', async () => {
      const tree = await open(screen(), t('relationship.addIdea'));
      const title = field(tree, t('relationship.gift'));
      expect(title.type).toBe('input');
      expect(title.props.placeholder).toBe(t('relationship.eGWeekendCabinGetaway'));
      fill(t('relationship.gift'), '  Pottery class  ');
      await submit(form(screen()));
      expect(addedGift().title).toBe('Pottery class');
      deliver(h, 'relationship_gift_ideas');
      expect(nodes(card(screen(), 'Pottery class')).some((node) => node.type === 'p' && text(node) === 'Pottery class')).toBe(true);
    });

    it('CONTROL-79FC25783765 the Link field is a URL input whose address is saved and becomes the card’s View link', async () => {
      const tree = await open(screen(), t('relationship.addIdea'));
      expect(field(tree, t('relationship.link')).props.type).toBe('url');
      (dialogs(tree)[0].props.onClose as () => void)();

      await addGift(() => { fill(t('relationship.link'), ' https://cabins.example/pine '); });
      expect(addedGift().url).toBe('https://cabins.example/pine');
      deliver(h, 'relationship_gift_ideas');
      const link = byName(card(screen(), 'Cabin weekend'), t('relationship.view'), 'a');
      expect(link.props.href).toBe('https://cabins.example/pine');
    });

    it('CONTROL-4C62F1C902EB the price field takes dollars and cents, is saved in cents, and is shown and totalled as money', async () => {
      const tree = await open(screen(), t('relationship.addIdea'));
      expect(field(tree, t('relationship.approxPrice')).props).toMatchObject({ type: 'number', min: 0, step: '0.01', inputMode: 'decimal' });
      (dialogs(tree)[0].props.onClose as () => void)();

      await addGift(() => { fill(t('relationship.approxPrice'), '249.99'); });
      expect(addedGift().price_cents).toBe(24999);
      deliver(h, 'relationship_gift_ideas');
      expect(has(card(screen(), 'Cabin weekend'), '$249.99')).toBe(true);
      expect(has(screen(), '1 to buy · $249.99 to go')).toBe(true);
    });

    it('CONTROL-18D494CE61C0 the For field is saved trimmed and shown on the card', async () => {
      const tree = await open(screen(), t('relationship.addIdea'));
      const who = field(tree, 'For');
      expect(who.type).toBe('input');
      expect(who.props.placeholder).toBe(t('relationship.partnersName'));
      (dialogs(tree)[0].props.onClose as () => void)();

      await addGift(() => { fill('For', ' Sam '); });
      expect(addedGift().for_name).toBe('Sam');
      deliver(h, 'relationship_gift_ideas');
      expect(nodes(card(screen(), 'Cabin weekend')).some((node) => node.type === 'p' && text(node) === 'For Sam')).toBe(true);
    });

    it('CONTROL-0C938DEC75F3 the Occasion field is saved trimmed and shown beside who the gift is for', async () => {
      const tree = await open(screen(), t('relationship.addIdea'));
      const occasion = field(tree, t('relationship.occasion'));
      expect(occasion.type).toBe('input');
      expect(occasion.props.placeholder).toBe(t('relationship.anniversaryBirthday'));
      (dialogs(tree)[0].props.onClose as () => void)();

      await addGift(() => { fill('For', 'Sam'); fill(t('relationship.occasion'), ' Tenth anniversary '); });
      expect(addedGift().occasion).toBe('Tenth anniversary');
      deliver(h, 'relationship_gift_ideas');
      expect(nodes(card(screen(), 'Cabin weekend')).some((node) => node.type === 'p' && text(node) === 'For Sam · Tenth anniversary')).toBe(true);
    });

    it('CONTROL-16A321351D6E the Notes field of a gift is saved trimmed as the reason and shown on the card', async () => {
      const tree = await open(screen(), t('relationship.addIdea'));
      const notes = field(tree, t('relationship.notes'));
      expect(notes.type).toBe('textarea');
      expect(notes.props.placeholder).toBe(t('relationship.whyItsAGreatFit'));
      (dialogs(tree)[0].props.onClose as () => void)();

      await addGift(() => { fill(t('relationship.notes'), '  Somewhere with no signal  '); });
      expect(addedGift().reason).toBe('Somewhere with no signal');
      deliver(h, 'relationship_gift_ideas');
      expect(nodes(card(screen(), 'Cabin weekend')).some((node) => node.type === 'p' && text(node) === 'Somewhere with no signal')).toBe(true);
    });

    it('CONTROL-5A58A16322EE Cancel in the gift dialog closes it without saving, and the next dialog starts blank', async () => {
      const tree = await open(screen(), t('relationship.addIdea'));
      fill(t('relationship.gift'), 'Never saved');
      const cancel = byName(tree, t('relationship.cancel'), 'button');
      expect(cancel.props.type).toBe('button');
      await click(cancel);
      expect(dialogs(screen())).toHaveLength(0);
      expect(db.table('relationship_gift_ideas')).toEqual([]);
      expect(writes('relationship_gift_ideas')).toHaveLength(0);
      const again = await open(screen(), t('relationship.addIdea'));
      expect(field(again, t('relationship.gift')).props.value).toBe('');
    });

    it('CONTROL-AC003A8C0B5B the gift dialog’s submit button is the form’s submit, reads Saving… and is disabled while the save runs', async () => {
      const tree = await open(screen(), t('relationship.addIdea'));
      const button = submitButton(tree);
      expect(text(button)).toBe('Save idea');
      expect(button.props.disabled).toBe(false);
      fill(t('relationship.gift'), 'Cabin weekend');

      const gate = deferred();
      hold = gate.promise;
      const saving = submit(form(screen()));
      await settle();
      const busy = submitButton(screen());
      expect(busy.props.disabled).toBe(true);
      expect(text(busy)).toBe('Saving…');
      expect(db.table('relationship_gift_ideas')).toEqual([]);

      gate.resolve();
      hold = null;
      await saving;
      expect(addedGift()).toMatchObject({ title: 'Cabin weekend' });
      expect(h.toasts.success).toEqual(['Gift idea saved']);
      expect(dialogs(screen())).toHaveLength(0);
      const again = submitButton(await open(screen(), t('relationship.addIdea')));
      expect(again.props.disabled).toBe(false);
      expect(text(again)).toBe('Save idea');
    });
  });

  describe('the partner preferences dialog', () => {
    const profile = () => {
      const rows = db.table('relationship_profile');
      expect(rows).toHaveLength(1);
      return rows[0];
    };

    it('CONTROL-D90652B65F32 the preferences dialog closes from its own close control without saving', async () => {
      db.seed('relationship_profile', [PROFILE]);
      const tree = await open(screen(), t('relationship.preferences'));
      expect(dialogs(tree)).toHaveLength(1);
      fill(t('relationship.partnersName'), 'Never saved');
      (dialogs(screen())[0].props.onClose as () => void)();
      expect(dialogs(screen())).toHaveLength(0);
      expect(profile().partner_name).toBe('Bo');
      expect(writes('relationship_profile')).toHaveLength(0);
      // Re-opened, it shows what is saved, not what was typed.
      expect(field(await open(screen(), t('relationship.preferences')), t('relationship.partnersName')).props.value).toBe('Bo');
    });

    it('CONTROL-D29D80AF27E1 submitting the preferences form creates the family’s profile the first time and updates it after', async () => {
      const blank = await open(screen(), t('relationship.preferences'));
      expect(field(blank, t('relationship.partnersName')).props.value).toBe('');
      expect(field(blank, t('relationship.typicalGiftBudget')).props.value).toBe('');
      fill(t('relationship.partnersName'), 'Sam');
      fill(t('relationship.interestsCommaSeparated'), 'coffee');
      await submit(form(screen()));

      expect(profile()).toMatchObject({ family_id: FAMILY, created_by: 'user-1', partner_name: 'Sam', partner_member_id: null, interests: ['coffee'], love_languages: [], gift_budget_cents: null, notes: null });
      expect(h.toasts.success).toEqual([t('relationshipModule.preferencesSaved')]);
      expect(dialogs(screen())).toHaveLength(0);
      deliver(h, 'relationship_profile');
      expect(has(screen(), t('relationship.headerDescriptionWith', { name: 'Sam' }))).toBe(true);

      await open(screen(), t('relationship.preferences'));
      fill(t('relationship.partnersName'), 'Samira');
      await submit(form(screen()));
      expect(profile()).toMatchObject({ partner_name: 'Samira', interests: ['coffee'] });
      expect(h.toasts.success).toHaveLength(2);
    });

    it('CONTROL-D29D80AF27E1 submitting the preferences form reports a failed or refused save with the dialog still open', async () => {
      db.seed('relationship_profile', [PROFILE]);
      await open(screen(), t('relationship.preferences'));
      fill(t('relationship.partnersName'), 'Sam');
      faultOn = failing('relationship_profile', 'update');
      await submit(form(screen()));
      expect(h.toasts.error).toEqual([failed]);
      expect(profile().partner_name).toBe('Bo');
      expect(dialogTitles(screen())).toEqual([t('relationship.partnerPreferences')]);
      expect(submitButton(screen()).props.disabled).toBe(false);
      faultOn = null;

      db.replace('relationship_profile', []);
      await submit(form(screen()));
      expect(h.toasts.error).toEqual([failed, notSaved]);
      expect(h.toasts.success).toEqual([]);
      expect(dialogTitles(screen())).toEqual([t('relationship.partnerPreferences')]);
    });

    it('CONTROL-3B352524ACC2 the Partner’s name field is saved trimmed and names the partner across the screen', async () => {
      db.seed('relationship_profile', [PROFILE]);
      expect(has(screen(), t('relationship.headerDescriptionWith', { name: 'Bo' }))).toBe(true);
      const name = field(await open(screen(), t('relationship.preferences')), t('relationship.partnersName'));
      expect(name.type).toBe('input');
      expect(name.props.placeholder).toBe(t('relationship.eGSam'));
      (dialogs(screen())[0].props.onClose as () => void)();

      await savePreference(t('relationship.partnersName'), '  Robin  ');
      expect(profile().partner_name).toBe('Robin');
      const after = screen();
      expect(has(after, t('relationship.headerDescriptionWith', { name: 'Robin' }))).toBe(true);
      expect(has(after, t('relationship.ideasHintWithPartner', { name: 'Robin' }))).toBe(true);
    });

    it('CONTROL-66974F779A5F the Link to member select lists the family, saves the member picked, and unlinks when cleared', async () => {
      db.seed('wishlist_items', [{ id: 'wish-1', title: 'Record player', price: 120, priority: 'high' }]);
      db.seed('relationship_profile', [{ ...PROFILE, partner_name: null, partner_member_id: null }]);
      const tree = await open(screen(), t('relationship.preferences'));
      const link = field(tree, t('relationship.linkToMember'));
      expect(link.type).toBe('select');
      expect(link.props.value).toBe('');
      expect(optionValues(link)).toEqual(['', 'member-1', 'member-2']);
      expect(optionLabels(link)).toEqual(['—', 'Ada', 'Bo']);
      expect(allByName(tree, t('relationship.fromWishlist'), 'button')).toHaveLength(0);

      fill(t('relationship.linkToMember'), 'member-2');
      await submit(form(screen()));
      expect(profile().partner_member_id).toBe('member-2');
      deliver(h, 'relationship_profile');
      // The member's own name stands in for a partner name nobody typed, and their wish list opens up.
      const linked = screen();
      expect(has(linked, t('relationship.headerDescriptionWith', { name: 'Bo' }))).toBe(true);
      expect(allByName(linked, t('relationship.fromWishlist'), 'button')).toHaveLength(1);

      await open(linked, t('relationship.preferences'));
      expect(field(screen(), t('relationship.linkToMember')).props.value).toBe('member-2');
      fill(t('relationship.linkToMember'), '');
      await submit(form(screen()));
      expect(profile().partner_member_id).toBeNull();
      deliver(h, 'relationship_profile');
      expect(has(screen(), t('relationship.headerDescription'))).toBe(true);
      expect(allByName(screen(), t('relationship.fromWishlist'), 'button')).toHaveLength(0);
    });

    it('CONTROL-A168AED83376 the Interests field is saved as a trimmed list and comes back joined', async () => {
      db.seed('relationship_profile', [PROFILE]);
      const interests = field(await open(screen(), t('relationship.preferences')), t('relationship.interestsCommaSeparated'));
      expect(interests.type).toBe('input');
      expect(interests.props.placeholder).toBe(t('relationship.hikingCoffeeVinylRecords'));
      (dialogs(screen())[0].props.onClose as () => void)();

      await savePreference(t('relationship.interestsCommaSeparated'), ' jazz , , film cameras,');
      expect(profile().interests).toEqual(['jazz', 'film cameras']);
      expect(profile().love_languages).toEqual(['quality time']);
      const reopened = await open(screen(), t('relationship.preferences'));
      expect(field(reopened, t('relationship.interestsCommaSeparated')).props.value).toBe('jazz, film cameras');
    });

    it('CONTROL-AC1D156B0A7B the Love languages field is saved as a trimmed list and comes back joined', async () => {
      db.seed('relationship_profile', [PROFILE]);
      const languages = field(await open(screen(), t('relationship.preferences')), t('relationship.loveLanguagesCommaSeparated'));
      expect(languages.type).toBe('input');
      expect(languages.props.placeholder).toBe(t('relationship.qualityTimeGiftsActsOfService'));
      (dialogs(screen())[0].props.onClose as () => void)();

      await savePreference(t('relationship.loveLanguagesCommaSeparated'), 'gifts,  acts of service ');
      expect(profile().love_languages).toEqual(['gifts', 'acts of service']);
      expect(profile().interests).toEqual(['hiking']);
      const reopened = await open(screen(), t('relationship.preferences'));
      expect(field(reopened, t('relationship.loveLanguagesCommaSeparated')).props.value).toBe('gifts, acts of service');
    });

    it('CONTROL-DEA6A8CE3B58 the gift budget field is saved in cents and caps what the wish list offers', async () => {
      db.seed('wishlist_items', [
        { id: 'wish-1', title: 'Record player', price: 120, priority: 'high' },
        { id: 'wish-2', title: 'Wool socks', price: 9.5, priority: 'low' },
      ]);
      db.seed('relationship_profile', [PROFILE]);
      const budget = field(await open(screen(), t('relationship.preferences')), t('relationship.typicalGiftBudget'));
      expect(budget.props).toMatchObject({ type: 'number', min: 0, step: '1' });
      (dialogs(screen())[0].props.onClose as () => void)();

      await savePreference(t('relationship.typicalGiftBudget'), '75');
      expect(profile().gift_budget_cents).toBe(7500);
      const offered = dialogs(await open(screen(), t('relationship.fromWishlist')))[0];
      expect(has(offered, 'Wool socks')).toBe(true);
      expect(has(offered, 'Record player')).toBe(false);
      (offered.props.onClose as () => void)();

      // Emptied, there is no budget and nothing is held back.
      await open(screen(), t('relationship.preferences'));
      expect(field(screen(), t('relationship.typicalGiftBudget')).props.value).toBe('75');
      fill(t('relationship.typicalGiftBudget'), '');
      await submit(form(screen()));
      expect(profile().gift_budget_cents).toBeNull();
      deliver(h, 'relationship_profile');
      expect(has(dialogs(await open(screen(), t('relationship.fromWishlist')))[0], 'Record player')).toBe(true);
    });

    it('CONTROL-C8F78F6A4877 the Notes field of the preferences is saved trimmed and comes back in the dialog', async () => {
      db.seed('relationship_profile', [PROFILE]);
      const notes = field(await open(screen(), t('relationship.preferences')), t('relationship.notes'));
      expect(notes.type).toBe('textarea');
      expect(notes.props.placeholder).toBe(t('relationship.sizesAllergiesWhatToAvoid'));
      (dialogs(screen())[0].props.onClose as () => void)();

      await savePreference(t('relationship.notes'), '  Size M, allergic to lilies  ');
      expect(profile().notes).toBe('Size M, allergic to lilies');
      const reopened = await open(screen(), t('relationship.preferences'));
      expect(field(reopened, t('relationship.notes')).props.value).toBe('Size M, allergic to lilies');
    });

    it('CONTROL-98A926F4729D Cancel in the preferences dialog closes it without saving', async () => {
      db.seed('relationship_profile', [PROFILE]);
      const tree = await open(screen(), t('relationship.preferences'));
      fill(t('relationship.partnersName'), 'Never saved');
      const cancel = byName(tree, t('relationship.cancel'), 'button');
      expect(cancel.props.type).toBe('button');
      await click(cancel);
      expect(dialogs(screen())).toHaveLength(0);
      expect(profile().partner_name).toBe('Bo');
      expect(writes('relationship_profile')).toHaveLength(0);
      expect(has(screen(), t('relationship.headerDescriptionWith', { name: 'Bo' }))).toBe(true);
    });

    it('CONTROL-97AD0A2DE8F4 the preferences dialog’s submit button is the form’s submit, reads Saving… and is disabled while the save runs', async () => {
      db.seed('relationship_profile', [PROFILE]);
      const tree = await open(screen(), t('relationship.preferences'));
      const button = submitButton(tree);
      expect(text(button)).toBe('Save preferences');
      expect(button.props.disabled).toBe(false);
      fill(t('relationship.partnersName'), 'Robin');

      const gate = deferred();
      hold = gate.promise;
      const saving = submit(form(screen()));
      await settle();
      const busy = submitButton(screen());
      expect(busy.props.disabled).toBe(true);
      expect(text(busy)).toBe('Saving…');
      expect(profile().partner_name).toBe('Bo');

      gate.resolve();
      hold = null;
      await saving;
      expect(profile().partner_name).toBe('Robin');
      expect(h.toasts.success).toEqual([t('relationshipModule.preferencesSaved')]);
      expect(dialogs(screen())).toHaveLength(0);
      const again = submitButton(await open(screen(), t('relationship.preferences')));
      expect(again.props.disabled).toBe(false);
      expect(text(again)).toBe('Save preferences');
    });
  });
});
