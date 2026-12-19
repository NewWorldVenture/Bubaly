// components/vacations/vacations-list.tsx — the Vacation Planner's front page.
// It lists the family's trips (the one under way or coming next as a hero card
// at the top, then a card per trip with its travellers and readiness), links
// to the trip calendar, and starts a new trip from a dialog. Every control on
// the page and in the dialog is driven here the way a user would: click, type,
// pick, tick, submit; and the outcome is read back from the database, the
// screen, the toasts and the router.
//
// The REAL VacationsList, rendered with tests/helpers/module-harness.tsx
// against an InMemorySupabase. Only module boundaries are replaced: the
// realtime hook, the Supabase client, app context, toast, the locale provider,
// next/link, the router and the UI primitives (plain host elements).
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { describeDbError } from '@/lib/supabase/errors';
import { createInMemorySupabase, withFaults, type FaultCall } from './helpers/in-memory-supabase';
import { byName, change, click, form, has, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import { at } from './helpers/source-order';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const router = vi.hoisted(() => ({ pushed: [] as string[] }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).realtimeQueryModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
// The shared ErrorState with its retry button, so the retry is reachable as
// the user sees it. ButtonLink is the real one, over the next/link stub.
vi.mock('@/components/ui/states', async () => {
  const { ui } = await import('./helpers/module-harness');
  const { createElement: el } = await import('react');
  return {
    ...ui,
    LoadingBlock: () => null,
    ErrorState: ({ message, onRetry }: { message: string; onRetry?: () => void }) => el('div', { role: 'alert' },
      message, onRetry ? el('button', { onClick: onRetry }, 'Try again') : null),
  };
});
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: (href: string) => { router.pushed.push(href); }, refresh: () => {} }) }));

const { VacationsList } = await import('@/components/vacations/vacations-list');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const FAMILY = h.app.familyId;
const fail = { code: 'XX000', message: 'database unavailable' };
let db: ReturnType<typeof createInMemorySupabase>;
let faultOn: ((table: string, calls: FaultCall[]) => typeof fail | null) | null;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  // Sunday 25 October 2026, 11:00 in New York (the family's zone).
  vi.setSystemTime(new Date('2026-10-25T15:00:00Z'));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase();
  faultOn = null;
  h.db = withFaults(db, (table, calls) => faultOn?.(table, calls) ?? null);
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.confirmAnswer = true; h.timeZone = 'America/New_York';
  router.pushed = [];
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

const trip = (id: string, title: string, start: string | null, end: string | null, more: Record<string, unknown> = {}) => ({
  id, family_id: FAMILY, title, kind: 'domestic', destination: null, status: 'planning',
  start_date: start, end_date: end, is_international: false, timezone: 'America/New_York', ...more,
});

const screen = (props: { openCreate?: boolean } = {}): ReactNode => render(h.hooks, createElement(VacationsList, props));
const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const tripLinks = (tree: ReactNode) => nodes(tree).filter((n) => n.type === 'a' && /\/dashboard\/vacations\/[^/]+\/overview$/.test(String(n.props.href)));
const inserts = () => h.calls.filter((call) => call.table === 'vacations' && call.calls.includes('insert'));

/** The control a Field wraps, found by the label the user reads. */
function field(tree: ReactNode, label: string): Node {
  const wrapper = nodes(tree).find((node) => node.type === 'label' && Array.isArray(node.props.children) && node.props.children[0] === label);
  if (!wrapper) throw new Error(`no field labelled ${label}`);
  const control = nodes(wrapper.props.children as ReactNode).find((node) => node.type === 'input' || node.type === 'select' || node.type === 'textarea');
  if (!control) throw new Error(`field ${label} holds no control`);
  return control;
}
/** The "International" tick box and the label that names it. */
function internationalBox(tree: ReactNode): { label: Node; box: Node } {
  const label = nodes(tree).find((node) => node.type === 'label' && nodes(node.props.children as ReactNode).some((n) => n.type === 'input' && n.props.type === 'checkbox'));
  if (!label) throw new Error('no tick box in the dialog');
  return { label, box: nodes(label.props.children as ReactNode).find((n) => n.type === 'input')! };
}
const tick = (box: Node, checked: boolean) => (box.props.onChange as (event: unknown) => void)({ target: { checked } });

/** Open the New trip dialog from the page's own button. */
async function openDialog(): Promise<ReactNode> {
  await click(byName(screen(), t('vacationsList.newTrip'), 'button'));
  return screen();
}
/** Type into (or pick in) the field with this label, and return the screen after. */
function fill(label: string, value: string): ReactNode {
  change(field(screen(), label), value);
  return screen();
}

describe('the Vacation Planner front page', () => {
  describe('the page', () => {
    it('CONTROL-4D1A8C26EC60 the Calendar link goes to the trip calendar', () => {
      const link = byName(screen(), t('vacationsList.calendar'), 'a');
      expect(link.props.href).toBe('/dashboard/vacations/calendar');
      // The link itself, not a link around a button (A11Y-001).
      expect(nodes(link.props.children as ReactNode).filter((n) => n.type === 'button' || n.type === 'a')).toEqual([]);
    });

    it('CONTROL-619C6C709DE3 the New trip button opens an empty New trip dialog', async () => {
      const before = screen();
      expect(dialogs(before)).toHaveLength(0);
      await click(byName(before, t('vacationsList.newTrip'), 'button'));
      const tree = screen();
      expect(dialogs(tree).map((d) => d.props['aria-label'])).toEqual([t('vacationsList.newTrip')]);
      expect(field(tree, t('vacationsList.tripName')).props.value).toBe('');
      expect(field(tree, t('vacationsList.type')).props.value).toBe('domestic');
      expect(internationalBox(tree).box.props.checked).toBe(false);
    });

    it('the /new route opens the dialog on arrival, after mount', () => {
      expect(dialogs(screen({ openCreate: true })).map((d) => d.props['aria-label'])).toEqual([t('vacationsList.newTrip')]);
    });

    it('CONTROL-03D75FD281B9 the hero card links to the next trip and shows its place, countdown and readiness', () => {
      db.seed('vacations', [
        trip('lake', 'Lake week', '2026-07-04', '2026-07-11'),
        trip('disney', 'Disney', '2026-12-19', '2026-12-26', { destination: 'Orlando, FL', kind: 'theme_park' }),
        trip('ski', 'Ski week', '2027-02-13', '2027-02-20'),
      ]);
      db.seed('vacation_travel_scores', [
        { id: 's1', family_id: FAMILY, vacation_id: 'disney', score: 40, computed_at: '2026-10-01T00:00:00Z' },
        { id: 's2', family_id: FAMILY, vacation_id: 'disney', score: 72, computed_at: '2026-10-20T00:00:00Z' },
        { id: 's3', family_id: FAMILY, vacation_id: 'ski', score: 15, computed_at: '2026-10-21T00:00:00Z' },
      ]);
      const hero = tripLinks(screen())[0];
      expect(hero.props.href).toBe('/dashboard/vacations/disney/overview');
      const words = text(hero);
      expect(words).toContain('Next trip');
      expect(words).toContain('Disney');
      expect(words).toContain('Orlando, FL');
      expect(words).toContain(t('tripCountdown.inDays', { count: 55 }));
      // The LATEST score for this trip, not an older one and not another trip's.
      expect(words).toContain('72');
      expect(words).not.toContain('40');
      expect(words).not.toContain('15');
    });

    it('CONTROL-BED2E049F82A each trip card links to its own trip and shows its status, travellers and readiness', () => {
      db.seed('vacations', [
        trip('disney', 'Disney', '2026-12-19', '2026-12-26', { destination: 'Orlando, FL', status: 'booked' }),
        trip('ski', 'Ski week', '2027-02-13', '2027-02-20', { kind: 'camping' }),
      ]);
      db.seed('vacation_members', [
        { id: 'm1', family_id: FAMILY, vacation_id: 'disney', member_id: 'member-1' },
        { id: 'm2', family_id: FAMILY, vacation_id: 'disney', member_id: 'member-2' },
        { id: 'm3', family_id: FAMILY, vacation_id: 'disney', guest_name: 'Grandma' },
        { id: 'm4', family_id: FAMILY, vacation_id: 'ski', member_id: 'member-1' },
      ]);
      db.seed('vacation_travel_scores', [{ id: 's1', family_id: FAMILY, vacation_id: 'disney', score: 88, computed_at: '2026-10-20T00:00:00Z' }]);
      const [, first, second] = tripLinks(screen());
      expect(tripLinks(screen())).toHaveLength(3);

      expect(first.props.href).toBe('/dashboard/vacations/disney/overview');
      const disney = text(first);
      expect(disney).toContain('Disney');
      expect(disney).toContain('Orlando, FL');
      expect(disney).toContain(t('tripStatus.booked'));
      expect(disney).toContain('Sat, Dec 19');
      expect(disney).toContain(' 3');
      expect(disney).toContain('Readiness 88%');
      expect(disney).toContain(t('tripCountdown.inDays', { count: 55 }));

      expect(second.props.href).toBe('/dashboard/vacations/ski/overview');
      const ski = text(second);
      expect(ski).toContain('Ski week');
      expect(ski).toContain(t('tripStatus.planning'));
      // No destination: the kind of trip stands in for it.
      expect(ski).toContain('Camping');
      expect(ski).toContain(' 1');
      expect(ski).toContain('Readiness —');
      expect(ski).not.toContain('%');
    });

    it('says there are no trips yet when the family has none', () => {
      const tree = screen();
      expect(has(tree, t('vacationsList.noTripsYet'))).toBe(true);
      expect(tripLinks(tree)).toHaveLength(0);
    });

    it('CONTROL-26FE91730827 a failed read shows the error, not "No trips yet", and Try again re-reads trips, travellers and scores', async () => {
      db.seed('vacations', [trip('disney', 'Disney', '2026-12-19', '2026-12-26')]);
      db.seed('vacation_members', [{ id: 'm1', family_id: FAMILY, vacation_id: 'disney', member_id: 'member-1' }]);
      h.rows = { vacations: [], vacation_members: [], vacation_travel_scores: [] };
      h.readErrors = { vacations: 'network down' };
      const broken = screen();
      expect(text(nodes(broken).find((node) => node.props.role === 'alert'))).toContain(t('vacationsList.couldNotLoadYourTrips'));
      expect(has(broken, t('vacationsList.noTripsYet'))).toBe(false);

      await click(byName(broken, 'Try again', 'button'));

      expect([...h.refreshes].sort()).toEqual(['vacation_members', 'vacation_travel_scores', 'vacations']);
      const healed = screen();
      expect(nodes(healed).find((node) => node.props.role === 'alert')).toBeUndefined();
      expect(tripLinks(healed).map((n) => n.props.href)).toEqual(['/dashboard/vacations/disney/overview', '/dashboard/vacations/disney/overview']);
      expect(text(tripLinks(healed)[1])).toContain(' 1');
    });

    it('a failed read of the travellers alone is an error too, not trips with nobody on them', () => {
      db.seed('vacations', [trip('disney', 'Disney', '2026-12-19', '2026-12-26')]);
      h.readErrors = { vacation_members: 'network down' };
      const tree = screen();
      expect(text(nodes(tree).find((node) => node.props.role === 'alert'))).toContain(t('vacationsList.couldNotLoadYourTrips'));
    });
  });

  describe('the New trip dialog', () => {
    it('CONTROL-76C1AD3E7954 closing the dialog (Escape, the X, the backdrop) removes it and saves nothing', async () => {
      const tree = await openDialog();
      const [dialog] = dialogs(tree);
      expect(dialog.props['aria-label']).toBe(t('vacationsList.newTrip'));
      (dialog.props.onClose as () => void)();
      expect(dialogs(screen())).toHaveLength(0);
      expect(db.table('vacations')).toEqual([]);
    });

    it('CONTROL-E0A9C8FFBDF3 Cancel closes the dialog without saving, and a reopened dialog is blank', async () => {
      await openDialog();
      const typed = fill(t('vacationsList.tripName'), 'Half a thought');
      const cancel = byName(form(typed), t('vacationsList.cancel'), 'button');
      expect(cancel.props.type).toBe('button');
      await click(cancel);
      expect(dialogs(screen())).toHaveLength(0);
      expect(db.table('vacations')).toEqual([]);
      expect(inserts()).toEqual([]);
      expect(field(await openDialog(), t('vacationsList.tripName')).props.value).toBe('');
    });

    it('CONTROL-CA1A50366113 the Trip name box is required, is trimmed on save, and a name of only spaces is refused', async () => {
      await openDialog();
      const name = field(screen(), t('vacationsList.tripName'));
      expect(name.type).toBe('input');
      expect(name.props.required).toBe(true);
      expect(name.props.placeholder).toBe(t('vacationsList.summerAtDisneyWorld'));

      // Spaces satisfy the browser's `required`; the handler refuses them.
      const spaced = fill(t('vacationsList.tripName'), '   ');
      expect(field(spaced, t('vacationsList.tripName')).props.value).toBe('   ');
      await submit(form(spaced));
      expect(h.toasts.error).toEqual([t('vacationsList.giveYourTripAName')]);
      expect(db.table('vacations')).toEqual([]);
      expect(dialogs(screen())).toHaveLength(1);

      const named = fill(t('vacationsList.tripName'), '  Kyoto in spring  ');
      expect(field(named, t('vacationsList.tripName')).props.value).toBe('  Kyoto in spring  ');
      await submit(form(named));
      expect(db.table('vacations').map((row) => row.title)).toEqual(['Kyoto in spring']);
    });

    it('CONTROL-A2C6E3543BC8 the Type list offers every kind of trip and the one picked is saved', async () => {
      await openDialog();
      const type = field(screen(), t('vacationsList.type'));
      expect(type.type).toBe('select');
      const options = nodes(type.props.children as ReactNode).filter((n) => n.type === 'option');
      expect(options.map((o) => o.props.value)).toEqual(['domestic', 'international', 'road_trip', 'flight', 'cruise', 'theme_park', 'camping', 'staycation', 'other']);
      expect(text(options[4])).toContain('Cruise');

      fill(t('vacationsList.tripName'), 'Alaska');
      const picked = fill(t('vacationsList.type'), 'cruise');
      expect(field(picked, t('vacationsList.type')).props.value).toBe('cruise');
      await submit(form(picked));
      expect(db.table('vacations')[0]).toMatchObject({ title: 'Alaska', kind: 'cruise' });
    });

    it('CONTROL-4793CFC20413 the Destination box is saved trimmed, and left empty it saves none', async () => {
      await openDialog();
      expect(field(screen(), t('vacationsList.destination')).props.placeholder).toBe(t('vacationsList.orlandoFl'));
      fill(t('vacationsList.tripName'), 'Spring');
      const typed = fill(t('vacationsList.destination'), '  Kyoto, Japan ');
      expect(field(typed, t('vacationsList.destination')).props.value).toBe('  Kyoto, Japan ');
      await submit(form(typed));
      expect(db.table('vacations')[0]).toMatchObject({ title: 'Spring', destination: 'Kyoto, Japan' });

      await openDialog();
      await submit(form(fill(t('vacationsList.tripName'), 'Somewhere')));
      expect(db.table('vacations').find((row) => row.title === 'Somewhere')).toMatchObject({ destination: null });
    });

    it('CONTROL-52EB6A4343D6 the Start date picker saves the day picked, and none when left empty', async () => {
      await openDialog();
      expect(field(screen(), t('vacationsList.startDate')).props.type).toBe('date');
      fill(t('vacationsList.tripName'), 'Spring');
      const picked = fill(t('vacationsList.startDate'), '2027-03-27');
      expect(field(picked, t('vacationsList.startDate')).props.value).toBe('2027-03-27');
      await submit(form(picked));
      expect(db.table('vacations')[0]).toMatchObject({ start_date: '2027-03-27', end_date: null });

      await openDialog();
      await submit(form(fill(t('vacationsList.tripName'), 'Someday')));
      expect(db.table('vacations').find((row) => row.title === 'Someday')).toMatchObject({ start_date: null });
    });

    it('CONTROL-2E720E1F0250 the End date picker saves the day picked alongside the start', async () => {
      await openDialog();
      expect(field(screen(), t('vacationsList.endDate')).props.type).toBe('date');
      fill(t('vacationsList.tripName'), 'Spring');
      fill(t('vacationsList.startDate'), '2027-03-27');
      const picked = fill(t('vacationsList.endDate'), '2027-04-03');
      expect(field(picked, t('vacationsList.endDate')).props.value).toBe('2027-04-03');
      await submit(form(picked));
      expect(db.table('vacations')[0]).toMatchObject({ start_date: '2027-03-27', end_date: '2027-04-03' });
    });

    it('CONTROL-A46AEF356571 the Budget box takes dollars and cents and saves whole cents, or none when empty', async () => {
      await openDialog();
      const budget = field(screen(), t('vacationsList.budget'));
      expect(budget.props).toMatchObject({ type: 'number', inputMode: 'decimal', step: '0.01' });
      fill(t('vacationsList.tripName'), 'Spring');
      const typed = fill(t('vacationsList.budget'), '4321.57');
      expect(field(typed, t('vacationsList.budget')).props.value).toBe('4321.57');
      await submit(form(typed));
      expect(db.table('vacations')[0]).toMatchObject({ budget_cents: 432157 });

      await openDialog();
      await submit(form(fill(t('vacationsList.tripName'), 'No budget')));
      expect(db.table('vacations').find((row) => row.title === 'No budget')).toMatchObject({ budget_cents: null });
    });

    it('CONTROL-263DA967D23E the International label wraps its tick box, so its words name the box and a tap on them ticks it', async () => {
      const { label, box } = internationalBox(await openDialog());
      expect(text(label).trim()).toBe(t('vacationsList.international'));
      expect(box.props.type).toBe('checkbox');
      // Wrapped, not pointed at: no htmlFor/id pair to drift apart.
      expect(label.props.htmlFor).toBeUndefined();
      expect(nodes(label.props.children as ReactNode).filter((n) => n.type === 'input')).toEqual([box]);
    });

    it('CONTROL-1675FBCFE545 the International tick box is saved ticked, and can be unticked again', async () => {
      await openDialog();
      fill(t('vacationsList.tripName'), 'Abroad');
      tick(internationalBox(screen()).box, true);
      expect(internationalBox(screen()).box.props.checked).toBe(true);
      await submit(form(screen()));
      expect(db.table('vacations')[0]).toMatchObject({ title: 'Abroad', is_international: true });

      await openDialog();
      fill(t('vacationsList.tripName'), 'At home');
      tick(internationalBox(screen()).box, true);
      tick(internationalBox(screen()).box, false);
      expect(internationalBox(screen()).box.props.checked).toBe(false);
      await submit(form(screen()));
      expect(db.table('vacations').find((row) => row.title === 'At home')).toMatchObject({ is_international: false });
    });

    it('a trip whose Type is International is an international trip: the box shows ticked and locked, and it is saved so', async () => {
      // The trip service's rule (lib/services/trips: `isInternational ?? kind ===
      // 'international'`). Saved as not international, the trip got no passport
      // check and a domestic packing list.
      await openDialog();
      fill(t('vacationsList.tripName'), 'Lisbon');
      const picked = fill(t('vacationsList.type'), 'international');
      expect(internationalBox(picked).box.props.checked).toBe(true);
      expect(internationalBox(picked).box.props.disabled).toBe(true);

      await submit(form(picked));
      expect(db.table('vacations')[0]).toMatchObject({ title: 'Lisbon', kind: 'international', is_international: true });

      // Another type hands the box back, still ticked (a cruise can be abroad),
      // and it can be unticked again.
      await openDialog();
      fill(t('vacationsList.tripName'), 'River cruise');
      fill(t('vacationsList.type'), 'international');
      const back = fill(t('vacationsList.type'), 'cruise');
      expect(internationalBox(back).box.props.checked).toBe(true);
      expect(Boolean(internationalBox(back).box.props.disabled)).toBe(false);
      tick(internationalBox(back).box, false);
      expect(internationalBox(screen()).box.props.checked).toBe(false);
      await submit(form(screen()));
      expect(db.table('vacations').find((row) => row.title === 'River cruise')).toMatchObject({ kind: 'cruise', is_international: false });
    });

    it('an End date before the Start date is refused with the reason, and the same day is a one-day trip', async () => {
      await openDialog();
      fill(t('vacationsList.tripName'), 'Backwards');
      fill(t('vacationsList.startDate'), '2027-04-03');
      const backwards = fill(t('vacationsList.endDate'), '2027-03-27');
      await submit(form(backwards));
      expect(h.toasts).toEqual({ success: [], error: [t('tripsModule.endDateBeforeStart')] });
      expect(db.table('vacations')).toEqual([]);
      expect(inserts()).toEqual([]);
      expect(router.pushed).toEqual([]);
      const after = screen();
      expect(dialogs(after)).toHaveLength(1);
      expect(field(after, t('vacationsList.endDate')).props.value).toBe('2027-03-27');

      await submit(form(fill(t('vacationsList.endDate'), '2027-04-03')));
      expect(db.table('vacations')[0]).toMatchObject({ title: 'Backwards', start_date: '2027-04-03', end_date: '2027-04-03' });
    });

    it('the Destination time zone box stores the proper IANA name, the family zone when blank, and refuses a zone nobody knows', async () => {
      await openDialog();
      expect(field(screen(), t('vacationsList.destinationTimeZone')).props.placeholder).toBe('America/New_York');
      fill(t('vacationsList.tripName'), 'Tokyo');
      const unknown = fill(t('vacationsList.destinationTimeZone'), 'Mars/Phobos');
      await submit(form(unknown));
      expect(h.toasts.error).toEqual([t('vacationsList.unknownTimeZone')]);
      expect(db.table('vacations')).toEqual([]);

      const typed = fill(t('vacationsList.destinationTimeZone'), ' asia/tokyo ');
      await submit(form(typed));
      expect(db.table('vacations')[0]).toMatchObject({ title: 'Tokyo', timezone: 'Asia/Tokyo' });

      await openDialog();
      await submit(form(fill(t('vacationsList.tripName'), 'Near home')));
      expect(db.table('vacations').find((row) => row.title === 'Near home')).toMatchObject({ timezone: 'America/New_York' });
    });

    it('CONTROL-260333221816 the Notes box is saved trimmed as the trip description, and none when empty', async () => {
      await openDialog();
      expect(field(screen(), t('vacationsList.notes')).type).toBe('textarea');
      fill(t('vacationsList.tripName'), 'Spring');
      const typed = fill(t('vacationsList.notes'), '  Cherry blossom week.\nBook early. ');
      expect(field(typed, t('vacationsList.notes')).props.value).toBe('  Cherry blossom week.\nBook early. ');
      await submit(form(typed));
      expect(db.table('vacations')[0]).toMatchObject({ description: 'Cherry blossom week.\nBook early.' });

      await openDialog();
      await submit(form(fill(t('vacationsList.tripName'), 'Quiet')));
      expect(db.table('vacations').find((row) => row.title === 'Quiet')).toMatchObject({ description: null });
    });

    it('CONTROL-C17C8E1C1019 submitting the form creates the trip for this family and member, says so, closes the dialog and opens the new trip', async () => {
      await openDialog();
      fill(t('vacationsList.tripName'), 'Kyoto in spring');
      fill(t('vacationsList.type'), 'flight');
      fill(t('vacationsList.destination'), 'Kyoto');
      fill(t('vacationsList.startDate'), '2027-03-27');
      fill(t('vacationsList.endDate'), '2027-04-03');
      fill(t('vacationsList.budget'), '6000');
      fill(t('vacationsList.destinationTimeZone'), 'Asia/Tokyo');
      tick(internationalBox(screen()).box, true);
      const tree = fill(t('vacationsList.notes'), 'Temples');
      expect(nodes(tree).filter((n) => n.type === 'form')).toHaveLength(1);

      await submit(form(tree));

      const rows = db.table('vacations');
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        family_id: FAMILY, created_by: h.app.userId, title: 'Kyoto in spring', kind: 'flight', destination: 'Kyoto',
        start_date: '2027-03-27', end_date: '2027-04-03', budget_cents: 600000, description: 'Temples',
        is_international: true, timezone: 'Asia/Tokyo',
      });
      expect(h.toasts).toEqual({ success: [t('vacationsList.tripCreated')], error: [] });
      expect(dialogs(screen())).toHaveLength(0);
      expect(router.pushed).toEqual([`/dashboard/vacations/${String(rows[0].id)}/overview`]);
    });

    it('a save the database refuses is reported, keeps the dialog and what was typed, and goes nowhere', async () => {
      await openDialog();
      const typed = fill(t('vacationsList.tripName'), 'Kyoto in spring');
      faultOn = (table, calls) => (table === 'vacations' && calls.some((c) => c.method === 'insert') ? fail : null);
      await submit(form(typed));
      expect(h.toasts).toEqual({ success: [], error: [describeDbError(fail)] });
      expect(db.table('vacations')).toEqual([]);
      expect(router.pushed).toEqual([]);
      const after = screen();
      expect(dialogs(after)).toHaveLength(1);
      expect(field(after, t('vacationsList.tripName')).props.value).toBe('Kyoto in spring');
      // And the button is live again for another try.
      expect(byName(form(after), t('vacationsList.createTrip'), 'button').props.disabled).toBe(false);

      faultOn = null;
      await submit(form(after));
      expect(db.table('vacations').map((row) => row.title)).toEqual(['Kyoto in spring']);
    });

    it('CONTROL-1A24EFD5E7B6 Create trip is the form\'s submit button, shows it is working while the save runs, and a second Enter does not save twice', async () => {
      await openDialog();
      const typed = fill(t('vacationsList.tripName'), 'Kyoto in spring');
      const button = byName(form(typed), t('vacationsList.createTrip'), 'button');
      expect(button.props.type).toBe('submit');
      expect(button.props.disabled).toBe(false);
      // The Cancel button comes first; Create trip is the form's only submit.
      const order = nodes(form(typed)).filter((n) => n.type === 'button').map((n) => text(n).trim());
      expect(at(order, t('vacationsList.cancel'))).toBeLessThan(at(order, t('vacationsList.createTrip')));
      expect(nodes(form(typed)).filter((n) => n.type === 'button' && n.props.type === 'submit')).toHaveLength(1);

      const onSubmit = form(typed).props.onSubmit as (event: unknown) => Promise<void>;
      let prevented = 0;
      const event = { preventDefault() { prevented += 1; }, currentTarget: {} };
      const first = onSubmit(event);
      const during = byName(form(screen()), t('vacationsList.createTrip'), 'button');
      expect(during.props.disabled).toBe(true);
      expect(during.props['data-loading']).toBe(true);
      // Enter again while it runs: no native submission, and no second insert.
      const second = (form(screen()).props.onSubmit as (event: unknown) => Promise<void>)(event);
      await Promise.all([first, second]);
      await settle();

      expect(prevented).toBe(2);
      expect(inserts()).toHaveLength(1);
      expect(db.table('vacations')).toHaveLength(1);
      expect(h.toasts.success).toEqual([t('vacationsList.tripCreated')]);
    });
  });
});
