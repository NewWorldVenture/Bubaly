// components/modules/trip-intel-module.tsx — Trip Intelligence. Calendar events
// that have a location are listed; "Research" asks the AI concierge about the
// place and saves the answer as a trip plan, "Plan departure" works out when to
// leave (drive time, traffic on the family's clock, weather) and writes a
// head-out reminder. Saved research expands in place; a saved departure can be
// re-checked or removed.
//
// The REAL TripIntelModule, rendered with tests/helpers/module-harness.tsx.
// Only module boundaries are replaced: the server actions, the router, the
// network (geocoding, forecast, routing, /api/ai/trip), localStorage, toast,
// confirm, the locale provider and the UI primitives (plain host elements).
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import type { Forecast, GeoResult } from '@/lib/weather/open-meteo';
import type { DriveEstimate } from '@/lib/trips/routing';
import type { TripRecommendations } from '@/lib/trips/research';
import { allByName, byName, change, click, has, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

type ActionResult = { ok: true } | { ok: false; error: string };
type ConfirmAsk = { title: string; body?: string };
const io = vi.hoisted(() => ({
  refreshes: 0,
  confirms: [] as ConfirmAsk[],
  store: new Map<string, string>(),
  saveTripPlan: vi.fn<(input: Record<string, unknown>) => Promise<ActionResult>>(),
  deleteTripPlan: vi.fn<(input: { id: string }) => Promise<ActionResult>>(),
  saveDeparturePlan: vi.fn<(input: Record<string, unknown>) => Promise<ActionResult>>(),
  refreshDeparturePlan: vi.fn<(input: Record<string, unknown>) => Promise<ActionResult>>(),
  deleteDeparturePlan: vi.fn<(input: { id: string }) => Promise<ActionResult>>(),
  geocodeCity: vi.fn<(query: string) => Promise<GeoResult[]>>(),
  fetchForecast: vi.fn<(lat: number, lng: number, days?: number) => Promise<Forecast | null>>(),
  driveEstimate: vi.fn<(from: { lat: number; lng: number }, to: { lat: number; lng: number }) => Promise<DriveEstimate | null>>(),
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {}, refresh: () => { io.refreshes += 1; } }) }));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
// The harness answer, and a record of what was asked.
vi.mock('@/components/ui/confirm', () => ({
  useConfirm: () => async (request: ConfirmAsk) => { io.confirms.push(request); return h.confirmAnswer; },
}));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/states', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/app/(app)/dashboard/trip-intel/actions', () => ({
  saveTripPlanAction: io.saveTripPlan,
  deleteTripPlanAction: io.deleteTripPlan,
  saveDeparturePlanAction: io.saveDeparturePlan,
  refreshDeparturePlanAction: io.refreshDeparturePlan,
  deleteDeparturePlanAction: io.deleteDeparturePlan,
}));
// The network calls only; weatherInfo and the distance maths stay real.
vi.mock('@/lib/weather/open-meteo', async (original) => ({
  ...(await original<object>()), geocodeCity: io.geocodeCity, fetchForecast: io.fetchForecast,
}));
vi.mock('@/lib/trips/routing', async (original) => ({ ...(await original<object>()), driveEstimate: io.driveEstimate }));

const { TripIntelModule } = await import('@/components/modules/trip-intel-module');
type ModuleProps = Parameters<typeof TripIntelModule>[0];

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);

// 18:30 on Monday 12 October in Los Angeles — the next day in UTC and in Tokyo.
const DINNER = { id: 'event-1', title: 'Dinner at the market', location: 'Pike Place Market, Seattle', startsAt: '2026-10-13T01:30:00Z', allDay: false, category: 'family', memberName: null };
const RECITAL = { id: 'event-2', title: 'Recital', location: 'Benaroya Hall', startsAt: '2026-10-15T02:00:00Z', allDay: false, category: 'school', memberName: 'Ben' };
const COAST = { id: 'event-3', title: 'Coast weekend', location: 'Cannon Beach', startsAt: '2026-10-17T00:00:00Z', allDay: true, category: 'family', memberName: null };
const MEMBERS = [
  { id: 'member-1', name: 'Ada', color: null },
  { id: 'member-2', name: 'Ben', color: null },
  { id: 'member-3', name: 'Cy', color: null },
];
const RECS: TripRecommendations = {
  overview: 'A waterfront market best seen on foot.',
  restaurants: [{ name: 'Matt’s in the Market', cuisine: 'Seafood', why: 'Window tables over the stalls', priceLevel: '$$$' }],
  activities: [{ name: 'Gum Wall', category: 'sightseeing', why: 'Two minutes from the fish stand' }],
  tips: ['Arrive before the cruise crowds.'],
};
const TRIP = {
  id: 'trip-1', title: 'Spring break', destination: 'Lisbon', startDate: '2027-03-20', endDate: null,
  members: ['Ada', 'Cy'], interests: 'tiles', weatherSummary: '☀️ Clear, 68°/55°', status: 'planned',
  recommendations: {
    overview: '', restaurants: [{ name: 'Cervejaria Ramiro', cuisine: 'Seafood', why: 'Order the prawns' }],
    activities: [{ name: 'Tram 28', category: 'transit', why: 'Ride it end to end' }], tips: ['Carry coins for the tram.'],
  },
};
const TRIP_TWO = { ...TRIP, id: 'trip-2', title: 'Summer cabin', destination: 'Tahoe', members: [], weatherSummary: null };
const DEPARTURE = {
  id: 'departure-1', title: 'Dinner at the market', origin: '12 Elm St, Tacoma', destination: 'Pike Place Market, Seattle',
  eventStart: DINNER.startsAt, prepMinutes: 30, parkMinutes: 10, bufferMinutes: 5, driveSeconds: 1800,
  trafficFactor: 1.2, weatherDelayMinutes: 0, weatherSummary: null, leaveBy: '2026-10-13T00:39:00Z', lastCheckedAt: null,
  destLat: 47.61, destLng: -122.34, originLat: 47.25, originLng: -122.44,
};
const DEPARTURE_TWO = { ...DEPARTURE, id: 'departure-2', title: 'Recital', destination: 'Benaroya Hall' };
const HOME = '12 Elm St, Tacoma';
const RAIN = '🌧️ Rain, 61°/48°';

const forecast = (): Forecast => ({
  current: { temp: 60, feelsLike: 58, code: 63, isDay: true, humidity: null, wind: null },
  daily: [
    // The UTC date of the dinner: clear. Its family date: rain.
    { date: '2026-10-13', code: 0, tempMax: 70.2, tempMin: 50.1, precipProb: 0, windMax: null, sunrise: null, sunset: null },
    { date: '2026-10-12', code: 63, tempMax: 61.4, tempMin: 48.2, precipProb: 80, windMax: null, sunrise: null, sunset: null },
  ],
  timezone: 'America/Los_Angeles',
});
const place = (latitude: number, longitude: number): GeoResult[] => [{ name: 'x', admin1: null, country: null, latitude, longitude }];

let props: ModuleProps;
let aiReply: { ok: boolean; body: unknown };
const fetchMock = vi.fn(async (..._args: [string, { body: string }]) => ({ ok: aiReply.ok, json: async () => aiReply.body }));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
  vi.setSystemTime(new Date('2026-10-10T15:00:00Z'));
  resetHookSlots(h.hooks);
  h.toasts = { success: [], error: [] }; h.confirmAnswer = true; h.timeZone = 'America/Los_Angeles';
  io.refreshes = 0; io.confirms = []; io.store = new Map();
  props = { upcoming: [DINNER, RECITAL, COAST], memberOptions: MEMBERS, tripPlans: [TRIP, TRIP_TWO], departurePlans: [DEPARTURE, DEPARTURE_TWO], tablesMissing: false };
  aiReply = { ok: true, body: { recommendations: RECS, source: 'ai' } };
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => io.store.get(key) ?? null,
    setItem: (key: string, value: string) => { io.store.set(key, value); },
  });
  for (const action of [io.saveTripPlan, io.deleteTripPlan, io.saveDeparturePlan, io.refreshDeparturePlan, io.deleteDeparturePlan]) {
    action.mockReset(); action.mockResolvedValue({ ok: true });
  }
  io.geocodeCity.mockReset();
  io.geocodeCity.mockImplementation(async (query) => (
    query === DINNER.location ? place(47.61, -122.34) : query === HOME ? place(47.25, -122.44) : []));
  io.fetchForecast.mockReset(); io.fetchForecast.mockImplementation(async () => forecast());
  io.driveEstimate.mockReset(); io.driveEstimate.mockResolvedValue({ seconds: 2400, meters: 32186.8 });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const screen = () => render(h.hooks, createElement(TripIntelModule, props));
const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const dialogTitles = (tree: ReactNode) => dialogs(tree).map((node) => node.props['aria-label']);
const posted = (call = 0) => JSON.parse(fetchMock.mock.calls[call][1].body) as Record<string, unknown>;

/** A `<label>` by the words the user reads. */
function labelled(tree: ReactNode, words: string): Node {
  const label = nodes(tree).find((node) => node.type === 'label' && text(node).trim() === words);
  if (!label) throw new Error(`no label reads ${words}`);
  return label;
}
/** The control a `<label for>` points at. */
function target(tree: ReactNode, label: Node): Node {
  const control = nodes(tree).find((node) => node.props.id === label.props.htmlFor);
  if (!control) throw new Error('the label points at nothing');
  return control;
}
/** The number input a `<label>` wraps. */
function wrapped(label: Node): Node {
  const control = nodes(label.props.children as ReactNode).find((node) => node.type === 'input');
  if (!control) throw new Error('the label wraps no input');
  return control;
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

async function openResearch(index = 0): Promise<ReactNode> {
  await click(allByName(screen(), t('tripIntel.research'))[index]);
  return screen();
}
async function researched(): Promise<ReactNode> {
  await click(byName(await openResearch(), 'Research this destination'));
  return screen();
}
async function openDeparture(index = 0): Promise<ReactNode> {
  await click(allByName(screen(), t('tripIntel.planDeparture'))[index]);
  return screen();
}
const homeField = (tree: ReactNode) => target(tree, labelled(tree, t('tripIntel.startingFromHomeAddressOrCity')));
/** Open the dinner's departure dialog, enter a start, and calculate. */
async function calculated(): Promise<ReactNode> {
  change(homeField(await openDeparture()), HOME);
  await click(byName(screen(), 'Calculate when to leave'));
  return screen();
}
const addToCalendar = (tree: ReactNode) => byName(tree, t('tripIntel.addLdquoHeadOutRdquoTo'));

describe('the list of upcoming events', () => {
  it('CONTROL-FDDE14E5B7D5 Research opens the research dialog for the event on its row', async () => {
    const before = screen();
    expect(has(before, 'Benaroya Hall · Wed, Oct 14, 7:00 PM · Ben')).toBe(true);
    expect(dialogs(before)).toHaveLength(0);
    const buttons = allByName(before, t('tripIntel.research'), 'button');
    expect(buttons).toHaveLength(3);

    await click(buttons[1]);
    expect(dialogTitles(screen())).toEqual(['Research · Benaroya Hall']);
  });

  it('CONTROL-726BA5CBDB61 Plan departure opens the departure dialog for a timed event, and an all-day event offers none', async () => {
    const before = screen();
    // Three events, one of them all-day: two can be driven to by a time.
    const buttons = allByName(before, t('tripIntel.planDeparture'), 'button');
    expect(buttons).toHaveLength(2);

    await click(buttons[1]);
    const after = screen();
    expect(dialogTitles(after)).toEqual(['Plan departure · Recital']);
    expect(has(dialogs(after)[0], 'Arrive by Wed, Oct 14, 7:00 PM')).toBe(true);
  });

  it('an all-day event is listed on its own date, with no time', () => {
    // Stored at UTC midnight of Saturday the 17th: Friday 5 PM on this family's clock.
    const tree = screen();
    expect(has(tree, 'Cannon Beach · Sat, Oct 17 Research')).toBe(true);
    expect(has(tree, 'Fri, Oct 16')).toBe(false);
  });
});

describe('researching a destination', () => {
  it('CONTROL-2D58D1358AD7 the research dialog starts with the event’s own member, and offers no Save trip while storage is not set up', async () => {
    props = { ...props, tablesMissing: true };
    expect(has(screen(), t('tripIntel.setupPending'))).toBe(true);
    await click(byName(await openResearch(1), 'Research this destination'));
    const after = screen();

    // The recital is Ben's: only he is going unless someone is added.
    expect(posted()).toMatchObject({ destination: 'Benaroya Hall', members: ['Ben'], startDate: '2026-10-14' });
    expect(has(after, RECS.overview)).toBe(true);
    expect(allByName(after, t('tripIntel.back'))).toHaveLength(1);
    expect(allByName(after, t('tripIntel.saveTrip'))).toHaveLength(0);
  });

  it('CONTROL-60F92D40C773 closing the research dialog dismisses it', async () => {
    const open = await openResearch();
    expect(dialogTitles(open)).toEqual(['Research · Pike Place Market, Seattle']);
    (dialogs(open)[0].props.onClose as () => void)();
    expect(dialogs(screen())).toHaveLength(0);
  });

  it('CONTROL-5496206AE43E the member chips are a group named "Who’s going?" with one chip per family member', async () => {
    const open = await openResearch();
    const group = nodes(open).find((node) => node.props.role === 'group');
    expect(group).toBeTruthy();
    const name = nodes(open).find((node) => node.props.id === group!.props['aria-labelledby']);
    expect(text(name)).toBe(t('tripIntel.whoAposSGoing'));
    const chips = nodes(group!.props.children as ReactNode).filter((node) => node.type === 'button');
    expect(chips.map((chip) => text(chip).trim())).toEqual(['Ada', 'Ben', 'Cy']);
    expect(chips.every((chip) => chip.props.type === 'button')).toBe(true);
  });

  it('CONTROL-DF7CEDAB8D06 a member chip takes that person out of the trip, and puts them back', async () => {
    const open = await openResearch();
    await click(byName(open, 'Ben', 'button'));
    await click(byName(screen(), 'Research this destination'));
    expect(posted(0).members).toEqual(['Ada', 'Cy']);

    await click(byName(screen(), t('tripIntel.back')));
    await click(byName(screen(), 'Ben', 'button'));
    await click(byName(screen(), 'Research this destination'));
    expect(posted(1).members).toEqual(['Ada', 'Cy', 'Ben']);

    await click(byName(screen(), t('tripIntel.saveTrip')));
    expect(io.saveTripPlan.mock.calls[0][0].members).toEqual(['Ada', 'Cy', 'Ben']);
  });

  it('CONTROL-184EECAE508E the interests box is labelled "What do you like?"', async () => {
    const open = await openResearch();
    const label = labelled(open, t('tripIntel.whatDoYouLikeFoodHistory'));
    const box = target(open, label);
    expect(box.type).toBe('textarea');
    expect(box.props.placeholder).toBe(t('tripIntel.eGGreatSeafoodWalkableHistory'));
  });

  it('CONTROL-553608CB6373 what is typed into the interests box is sent, saved with the trip, and remembered for next time', async () => {
    const open = await openResearch();
    const box = () => target(screen(), labelled(screen(), t('tripIntel.whatDoYouLikeFoodHistory')));
    expect(target(open, labelled(open, t('tripIntel.whatDoYouLikeFoodHistory'))).props.value).toBe('');
    change(box(), 'oysters and old bookshops');
    expect(box().props.value).toBe('oysters and old bookshops');

    await click(byName(screen(), 'Research this destination'));
    expect(posted().interests).toBe('oysters and old bookshops');
    await click(byName(screen(), t('tripIntel.saveTrip')));
    expect(io.saveTripPlan.mock.calls[0][0].interests).toBe('oysters and old bookshops');

    // A fresh visit to the page: the box comes back filled.
    resetHookSlots(h.hooks);
    const again = await openResearch(1);
    expect(target(again, labelled(again, t('tripIntel.whatDoYouLikeFoodHistory'))).props.value).toBe('oysters and old bookshops');
  });

  it('CONTROL-63B6572C05B4 "Research this destination" asks the concierge about the place on the family’s date and shows what it recommends', async () => {
    const reply = deferred<GeoResult[]>();
    io.geocodeCity.mockImplementationOnce(() => reply.promise);
    const open = await openResearch();
    const button = byName(open, 'Research this destination', 'button');
    expect(button.props.disabled).toBe(false);

    const running = click(button);
    await settle();
    const busy = byName(screen(), 'Researching…', 'button');
    expect(busy.props.disabled).toBe(true);
    reply.resolve(place(47.61, -122.34));
    await running;

    expect(io.geocodeCity).toHaveBeenCalledWith('Pike Place Market, Seattle');
    expect(io.fetchForecast).toHaveBeenCalledWith(47.61, -122.34, 7);
    expect(fetchMock.mock.calls[0][0]).toBe('/api/ai/trip');
    // 01:30Z on the 13th is the evening of the 12th for this family: its date, and its rain.
    expect(posted()).toEqual({
      destination: 'Pike Place Market, Seattle', interests: '', members: ['Ada', 'Ben', 'Cy'],
      startDate: '2026-10-12', weatherSummary: `${RAIN}, 80% precip`,
    });
    const after = screen();
    expect(has(after, `${RAIN}, 80% precip`)).toBe(true);
    expect(has(after, RECS.overview)).toBe(true);
    expect(has(after, 'Matt’s in the Market')).toBe(true);
    expect(has(after, 'Seafood · $$$')).toBe(true);
    expect(has(after, 'Gum Wall')).toBe(true);
    expect(has(after, 'Arrive before the cruise crowds.')).toBe(true);
    expect(has(after, t('tripIntel.aiIsnAposTConfiguredShowing'))).toBe(false);
    expect(allByName(after, 'Research this destination')).toHaveLength(0);
    expect(h.toasts.error).toEqual([]);
  });

  it('general guidance is labelled as such when no AI provider answered', async () => {
    aiReply = { ok: true, body: { recommendations: RECS, source: 'fallback' } };
    expect(has(await researched(), t('tripIntel.aiIsnAposTConfiguredShowing'))).toBe(true);
  });

  it('a place that cannot be found is still researched, without a forecast', async () => {
    await click(byName(await openResearch(1), 'Research this destination'));
    expect(io.fetchForecast).not.toHaveBeenCalled();
    expect(posted().weatherSummary).toBeNull();
    await click(byName(screen(), t('tripIntel.saveTrip')));
    expect(io.saveTripPlan.mock.calls[0][0]).toMatchObject({ destLat: null, destLng: null, weatherSummary: null });
  });

  it('a refused research request shows the server’s reason and leaves the form ready to retry', async () => {
    aiReply = { ok: false, body: { error: 'You have used today’s AI allowance.' } };
    const after = await researched();
    expect(h.toasts.error).toEqual(['You have used today’s AI allowance.']);
    expect(byName(after, 'Research this destination').props.disabled).toBe(false);
    expect(has(after, RECS.overview)).toBe(false);
  });

  it('a research request that never arrives says so and leaves the form ready to retry', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const after = await researched();
    expect(h.toasts.error).toEqual([t('tripIntelModule.networkProblemPleaseTryAgain')]);
    expect(byName(after, 'Research this destination').props.disabled).toBe(false);
  });

  it('a save that never reaches the server says so and gives Save trip back', async () => {
    io.saveTripPlan.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await click(byName(await researched(), t('tripIntel.saveTrip')));
    const after = screen();
    expect(h.toasts).toEqual({ success: [], error: [t('tripIntelModule.networkProblemPleaseTryAgain')] });
    expect(byName(after, t('tripIntel.saveTrip')).props.disabled).toBe(false);
    expect(has(after, RECS.overview)).toBe(true);
    expect(io.refreshes).toBe(0);
  });

  it('CONTROL-566D582678BC Back returns from the recommendations to the form', async () => {
    const results = await researched();
    expect(allByName(results, 'Research this destination')).toHaveLength(0);
    await click(byName(results, t('tripIntel.back'), 'button'));
    const form = screen();
    expect(has(form, RECS.overview)).toBe(false);
    expect(allByName(form, 'Research this destination')).toHaveLength(1);
    expect(allByName(form, t('tripIntel.saveTrip'))).toHaveLength(0);
    expect(dialogTitles(form)).toEqual(['Research · Pike Place Market, Seattle']);
  });

  it('CONTROL-1FAC285CC1FC Save trip stores the research against the event, then closes and reloads the page', async () => {
    const saving = deferred<ActionResult>();
    io.saveTripPlan.mockImplementationOnce(() => saving.promise);
    const results = await researched();
    const button = byName(results, t('tripIntel.saveTrip'), 'button');
    expect(button.props.disabled).toBe(false);

    const running = click(button);
    await settle();
    expect(byName(screen(), t('tripIntel.saveTrip')).props.disabled).toBe(true);
    saving.resolve({ ok: true });
    await running;

    expect(io.saveTripPlan).toHaveBeenCalledTimes(1);
    expect(io.saveTripPlan).toHaveBeenCalledWith({
      title: 'Dinner at the market', destination: 'Pike Place Market, Seattle', destLat: 47.61, destLng: -122.34,
      startDate: '2026-10-12', members: ['Ada', 'Ben', 'Cy'], interests: null, recommendations: RECS,
      weatherSummary: `${RAIN}, 80% precip`, eventId: 'event-1',
    });
    expect(h.toasts.success).toEqual([t('tripIntelModule.tripResearchSaved')]);
    expect(dialogs(screen())).toHaveLength(0);
    expect(io.refreshes).toBe(1);
  });

  it('a trip that could not be saved says why and keeps the recommendations open', async () => {
    io.saveTripPlan.mockResolvedValueOnce({ ok: false, error: 'A title and destination are required.' });
    await click(byName(await researched(), t('tripIntel.saveTrip')));
    const after = screen();
    expect(h.toasts.error).toEqual(['A title and destination are required.']);
    expect(h.toasts.success).toEqual([]);
    expect(has(after, RECS.overview)).toBe(true);
    expect(byName(after, t('tripIntel.saveTrip')).props.disabled).toBe(false);
    expect(io.refreshes).toBe(0);
  });
});

describe('saved trip research', () => {
  /** The card's own header button: the one whose text starts with the trip's title. */
  const header = (tree: ReactNode, title: string) => byName(tree, new RegExp(`^${title}`), 'button');

  it('CONTROL-36FA746B5D42 a saved trip’s header opens its recommendations, and closes them again', async () => {
    const closed = screen();
    expect(text(header(closed, 'Spring break'))).toBe('Spring breakLisbon · Ada, Cy · Mar 20');
    expect(text(header(closed, 'Summer cabin'))).toBe('Summer cabinTahoe · Mar 20');
    expect(has(closed, 'Cervejaria Ramiro')).toBe(false);

    await click(header(closed, 'Spring break'));
    const open = screen();
    expect(has(open, 'Cervejaria Ramiro')).toBe(true);
    expect(has(open, 'Tram 28')).toBe(true);
    expect(has(open, 'Carry coins for the tram.')).toBe(true);
    // Only the one that was opened: the other trip has the same recommendations and no forecast line.
    expect(text(open).split('Cervejaria Ramiro')).toHaveLength(2);
    expect(has(open, '☀️ Clear, 68°/55°')).toBe(true);

    await click(header(open, 'Spring break'));
    expect(has(screen(), 'Cervejaria Ramiro')).toBe(false);
  });

  it('CONTROL-F00363857070 Remove on a saved trip deletes that trip and reloads the page', async () => {
    const deleting = deferred<ActionResult>();
    io.deleteTripPlan.mockImplementationOnce(() => deleting.promise);
    // Departures first, then trips: the fourth Remove is the second trip's.
    const buttons = allByName(screen(), t('tripIntel.remove'), 'button');
    expect(buttons).toHaveLength(4);

    const running = click(buttons[3]);
    await settle();
    const pending = allByName(screen(), t('tripIntel.remove'), 'button');
    expect(pending.map((button) => button.props.disabled)).toEqual([false, false, false, true]);
    deleting.resolve({ ok: true });
    await running;

    expect(io.confirms).toEqual([{ title: 'Delete “Summer cabin”?', body: t('confirm.cannotBeUndone') }]);
    expect(io.deleteTripPlan.mock.calls).toEqual([[{ id: 'trip-2' }]]);
    expect(io.deleteDeparturePlan).not.toHaveBeenCalled();
    expect(h.toasts.success).toEqual([t('tripIntelModule.removed')]);
    expect(io.refreshes).toBe(1);
    expect(allByName(screen(), t('tripIntel.remove'))[3].props.disabled).toBe(false);
  });

  it('a saved trip that could not be removed says why and stays', async () => {
    io.deleteTripPlan.mockResolvedValueOnce({ ok: false, error: 'Could not delete that trip plan.' });
    await click(allByName(screen(), t('tripIntel.remove'))[2]);
    expect(io.deleteTripPlan.mock.calls).toEqual([[{ id: 'trip-1' }]]);
    expect(h.toasts).toEqual({ success: [], error: ['Could not delete that trip plan.'] });
    expect(io.refreshes).toBe(0);
    expect(allByName(screen(), t('tripIntel.remove'))[2].props.disabled).toBe(false);
  });

  it('a saved trip is kept when the question "Delete?" is answered no', async () => {
    h.confirmAnswer = false;
    await click(allByName(screen(), t('tripIntel.remove'))[2]);
    expect(io.confirms).toEqual([{ title: 'Delete “Spring break”?', body: t('confirm.cannotBeUndone') }]);
    expect(io.deleteTripPlan).not.toHaveBeenCalled();
    expect(h.toasts).toEqual({ success: [], error: [] });
    expect(io.refreshes).toBe(0);
    expect(allByName(screen(), t('tripIntel.remove'))[2].props.disabled).toBe(false);
  });

  it('a removal that never reaches the server says so and gives the button back', async () => {
    io.deleteTripPlan.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await click(allByName(screen(), t('tripIntel.remove'))[2]);
    expect(h.toasts).toEqual({ success: [], error: [t('tripIntelModule.networkProblemPleaseTryAgain')] });
    expect(allByName(screen(), t('tripIntel.remove'))[2].props.disabled).toBe(false);
    expect(io.refreshes).toBe(0);
  });

  it('a list that could not be read is said to be unread', () => {
    props = { ...props, tripPlans: [], departurePlans: [], unavailable: { tripPlans: true, departures: true } };
    const alerts = nodes(screen()).filter((node) => node.props.role === 'alert').map((node) => text(node));
    expect(alerts).toEqual([t('tripIntel.savedDeparturesUnavailable'), t('tripIntel.savedTripResearchUnavailable')]);
  });
});

describe('planning a departure', () => {
  it('CONTROL-16375C7416E0 the departure dialog shows where and when to arrive, and offers no calendar button while storage is not set up', async () => {
    props = { ...props, tablesMissing: true };
    const open = await openDeparture();
    expect(has(dialogs(open)[0], 'Pike Place Market, Seattle')).toBe(true);
    expect(has(dialogs(open)[0], 'Arrive by Mon, Oct 12, 6:30 PM')).toBe(true);

    const after = await calculated();
    expect(has(dialogs(after)[0], 'Leave by5:06 PM')).toBe(true);
    expect(allByName(after, t('tripIntel.addLdquoHeadOutRdquoTo'))).toHaveLength(0);
  });

  it('CONTROL-1DAB75B6B041 closing the departure dialog dismisses it', async () => {
    const open = await openDeparture();
    expect(dialogTitles(open)).toEqual(['Plan departure · Dinner at the market']);
    (dialogs(open)[0].props.onClose as () => void)();
    expect(dialogs(screen())).toHaveLength(0);
  });

  it('CONTROL-1827358ECA4E the starting-point box is labelled "Starting from (home address or city)"', async () => {
    const open = await openDeparture();
    const box = target(open, labelled(open, t('tripIntel.startingFromHomeAddressOrCity')));
    expect(box.type).toBe('input');
    expect(box.props.placeholder).toBe(t('tripIntel.eG123MainStAtlanta'));
    expect(box.props.value).toBe('');
  });

  it('CONTROL-99D8FCE7F4CE the starting point typed is the one the drive is measured from, saved as the origin, and remembered', async () => {
    const open = await openDeparture();
    change(homeField(open), HOME);
    expect(homeField(screen()).props.value).toBe(HOME);
    await click(byName(screen(), 'Calculate when to leave'));

    expect(io.geocodeCity.mock.calls.map(([query]) => query)).toEqual([HOME, 'Pike Place Market, Seattle']);
    expect(io.driveEstimate).toHaveBeenCalledWith({ lat: 47.25, lng: -122.44 }, { lat: 47.61, lng: -122.34 });
    await click(addToCalendar(screen()));
    expect(io.saveDeparturePlan.mock.calls[0][0]).toMatchObject({ origin: HOME, originLat: 47.25, originLng: -122.44 });

    resetHookSlots(h.hooks);
    expect(homeField(await openDeparture(1)).props.value).toBe(HOME);
  });

  it('a starting point edited after calculating withdraws the old leave-by time until it is checked again', async () => {
    const before = await calculated();
    expect(has(dialogs(before)[0], 'Leave by5:06 PM')).toBe(true);
    change(homeField(before), 'Pier 70, Bellingham');

    const edited = screen();
    expect(homeField(edited).props.value).toBe('Pier 70, Bellingham');
    // The 5:06 was measured from Tacoma: it is not offered, or saved, for Bellingham.
    expect(has(dialogs(edited)[0], t('tripIntel.leaveBy'))).toBe(false);
    expect(allByName(edited, t('tripIntel.addLdquoHeadOutRdquoTo'))).toHaveLength(0);
    expect(allByName(edited, 'Calculate when to leave')).toHaveLength(1);
    expect(io.saveDeparturePlan).not.toHaveBeenCalled();
  });

  it('an empty starting point is asked for before anything is looked up', async () => {
    const open = await openDeparture();
    change(homeField(open), '   ');
    await click(byName(screen(), 'Calculate when to leave'));
    expect(h.toasts.error).toEqual([t('tripIntelModule.enterYourStartingAddressOr')]);
    expect(io.geocodeCity).not.toHaveBeenCalled();
    expect(has(dialogs(screen())[0], t('tripIntel.leaveBy'))).toBe(false);
  });

  it('CONTROL-BE4A3A7C8394 the get-ready minutes are labelled "Get ready (min)" and start at 30', async () => {
    const field = wrapped(labelled(await openDeparture(), t('tripIntel.getReadyMin')));
    expect(field.props).toMatchObject({ type: 'number', min: '0', max: '240', value: 30 });
  });

  it('CONTROL-CBB764F111F6 the get-ready minutes move when to start getting ready, and are saved', async () => {
    const before = await calculated();
    expect(has(before, 'start getting ready at 4:36 PM')).toBe(true);
    change(wrapped(labelled(before, t('tripIntel.getReadyMin'))), '45');

    const after = screen();
    expect(wrapped(labelled(after, t('tripIntel.getReadyMin'))).props.value).toBe(45);
    expect(has(after, 'start getting ready at 4:21 PM')).toBe(true);
    expect(has(after, 'Get ready45 min')).toBe(true);
    await click(addToCalendar(after));
    expect(io.saveDeparturePlan.mock.calls[0][0]).toMatchObject({ prepMinutes: 45, parkMinutes: 10, bufferMinutes: 5 });
  });

  it('CONTROL-64B487580618 the parking minutes are labelled "Park & walk (min)" and start at 10', async () => {
    const field = wrapped(labelled(await openDeparture(), t('tripIntel.parkWalkMin')));
    expect(field.props).toMatchObject({ type: 'number', min: '0', max: '120', value: 10 });
  });

  it('CONTROL-ACE9E3EFBAF6 the parking minutes move the leave-by time, and are saved', async () => {
    const before = await calculated();
    expect(has(before, 'Leave by5:06 PM')).toBe(true);
    change(wrapped(labelled(before, t('tripIntel.parkWalkMin'))), '25');

    const after = screen();
    expect(wrapped(labelled(after, t('tripIntel.parkWalkMin'))).props.value).toBe(25);
    expect(has(after, 'Leave by4:51 PM')).toBe(true);
    expect(has(after, 'Park & walk in25 min')).toBe(true);
    expect(has(after, 'Total travel99 min')).toBe(true);
    await click(addToCalendar(after));
    expect(io.saveDeparturePlan.mock.calls[0][0]).toMatchObject({ prepMinutes: 30, parkMinutes: 25, bufferMinutes: 5 });
  });

  it('CONTROL-864A50FE0D60 the arrive-early minutes are labelled "Arrive early (min)" and start at 5', async () => {
    const field = wrapped(labelled(await openDeparture(), t('tripIntel.arriveEarlyMin')));
    expect(field.props).toMatchObject({ type: 'number', min: '0', max: '120', value: 5 });
  });

  it('CONTROL-1464F69DCBDB the arrive-early minutes move the leave-by time, and are saved', async () => {
    const before = await calculated();
    change(wrapped(labelled(before, t('tripIntel.arriveEarlyMin'))), '35');

    const after = screen();
    expect(wrapped(labelled(after, t('tripIntel.arriveEarlyMin'))).props.value).toBe(35);
    expect(has(after, 'Leave by4:36 PM')).toBe(true);
    expect(has(after, 'Arrive-early buffer35 min')).toBe(true);
    expect(has(after, 'Total travel114 min')).toBe(true);
    await click(addToCalendar(after));
    expect(io.saveDeparturePlan.mock.calls[0][0]).toMatchObject({ prepMinutes: 30, parkMinutes: 10, bufferMinutes: 35 });
  });

  it('CONTROL-9A9250829D9C "Calculate when to leave" works out the leave-by time from the drive, the family’s rush hour and the weather', async () => {
    const route = deferred<DriveEstimate | null>();
    io.driveEstimate.mockImplementationOnce(() => route.promise);
    change(homeField(await openDeparture()), HOME);
    const button = byName(screen(), 'Calculate when to leave', 'button');
    expect(button.props.disabled).toBe(false);

    const running = click(button);
    await settle();
    expect(byName(screen(), 'Checking traffic & weather…', 'button').props.disabled).toBe(true);
    route.resolve({ seconds: 2400, meters: 32186.8 });
    await running;

    const after = screen();
    // 40 minutes of road at Monday 18:30's ×1.5, 9 of rain, 10 to park, 5 early: 84 before 6:30 PM.
    expect(has(after, 'Leave by5:06 PM')).toBe(true);
    expect(has(after, 'Leave in 57h 6m · start getting ready at 4:36 PM')).toBe(true);
    expect(has(after, 'Drive60 min')).toBe(true);
    expect(has(after, 'Weather delay9 min')).toBe(true);
    expect(has(after, 'Total travel84 min')).toBe(true);
    expect(has(after, '📍 20 mi')).toBe(true);
    expect(has(after, '🚦 traffic ×1.50')).toBe(true);
    expect(has(after, `${RAIN}, 80% precip`)).toBe(true);
    expect(has(after, t('tripIntel.estimatedRoute'))).toBe(false);
    expect(io.fetchForecast).toHaveBeenCalledWith(47.61, -122.34, 7);
    // The same button now re-runs the check.
    expect(allByName(after, 'Calculate when to leave')).toHaveLength(0);
    expect(byName(after, 'Recheck', 'button').props.disabled).toBe(false);
    await click(byName(after, 'Recheck'));
    expect(io.driveEstimate).toHaveBeenCalledTimes(2);
  });

  it('a route that cannot be fetched is estimated from the distance and marked as an estimate', async () => {
    io.driveEstimate.mockResolvedValueOnce(null);
    const after = await calculated();
    expect(has(after, t('tripIntel.estimatedRoute'))).toBe(true);
    // About 25.3 straight-line miles at 30 mph, at ×1.5.
    expect(has(after, 'Drive76 min')).toBe(true);
  });

  it('a forecast that cannot be fetched still gives a leave-by time, without the weather', async () => {
    io.fetchForecast.mockRejectedValueOnce(new Error('timeout'));
    const after = await calculated();
    // 60 of road, 10 to park, 5 early, no rain: 75 before 6:30 PM.
    expect(has(dialogs(after)[0], 'Leave by5:15 PM')).toBe(true);
    expect(has(after, 'Weather delay')).toBe(false);
    expect(byName(after, 'Recheck').props.disabled).toBe(false);
    await click(addToCalendar(after));
    expect(io.saveDeparturePlan.mock.calls[0][0]).toMatchObject({ weatherDelayMinutes: 0, weatherSummary: null, driveSeconds: 2400 });
  });

  it('an address that cannot be found is reported, and nothing is calculated', async () => {
    change(homeField(await openDeparture()), 'nowhere at all');
    await click(byName(screen(), 'Calculate when to leave'));
    const after = screen();
    expect(h.toasts.error).toEqual([t('tripIntelModule.couldNotLocateOneOf')]);
    expect(io.driveEstimate).not.toHaveBeenCalled();
    expect(has(dialogs(after)[0], t('tripIntel.leaveBy'))).toBe(false);
    expect(byName(after, 'Calculate when to leave').props.disabled).toBe(false);
  });

  it('CONTROL-93329D9C8694 "Add head out to calendar" saves the plan for the event, then closes and reloads the page', async () => {
    const saving = deferred<ActionResult>();
    io.saveDeparturePlan.mockImplementationOnce(() => saving.promise);
    const button = addToCalendar(await calculated());
    expect(button.type).toBe('button');
    expect(button.props.disabled).toBe(false);

    const running = click(button);
    await settle();
    expect(addToCalendar(screen()).props.disabled).toBe(true);
    saving.resolve({ ok: true });
    await running;

    expect(io.saveDeparturePlan).toHaveBeenCalledTimes(1);
    expect(io.saveDeparturePlan).toHaveBeenCalledWith({
      title: 'Dinner at the market', eventId: 'event-1', eventStart: '2026-10-13T01:30:00Z',
      origin: HOME, originLat: 47.25, originLng: -122.44,
      destination: 'Pike Place Market, Seattle', destLat: 47.61, destLng: -122.34,
      prepMinutes: 30, parkMinutes: 10, bufferMinutes: 5,
      driveSeconds: 2400, trafficFactor: 1.5, weatherDelayMinutes: 9, weatherSummary: `${RAIN}, 80% precip`,
    });
    expect(h.toasts.success).toEqual([t('tripIntelModule.addedToYourCalendarWe')]);
    expect(dialogs(screen())).toHaveLength(0);
    expect(io.refreshes).toBe(1);
  });

  it('a departure save that never reaches the server says so and gives the button back', async () => {
    io.saveDeparturePlan.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await click(addToCalendar(await calculated()));
    const after = screen();
    expect(h.toasts).toEqual({ success: [], error: [t('tripIntelModule.networkProblemPleaseTryAgain')] });
    expect(addToCalendar(after).props.disabled).toBe(false);
    expect(dialogTitles(after)).toEqual(['Plan departure · Dinner at the market']);
    expect(io.refreshes).toBe(0);
  });

  it('a departure that could not be saved says why and keeps the plan open', async () => {
    io.saveDeparturePlan.mockResolvedValueOnce({ ok: false, error: 'Those minutes are out of range.' });
    await click(addToCalendar(await calculated()));
    const after = screen();
    expect(h.toasts).toEqual({ success: [], error: ['Those minutes are out of range.'] });
    expect(dialogTitles(after)).toEqual(['Plan departure · Dinner at the market']);
    expect(addToCalendar(after).props.disabled).toBe(false);
    expect(io.refreshes).toBe(0);
  });
});

describe('a saved departure', () => {
  it('shows its leave-by time and how long is left on the family’s clock', () => {
    const tree = screen();
    expect(has(tree, 'Pike Place Market, Seattle Arrive by 6:30 PM')).toBe(true);
    expect(has(tree, 'Plenty of time')).toBe(true);
    expect(has(tree, '🚗 36 min drive')).toBe(true);
    expect(has(tree, '🚦 ×1.20')).toBe(true);
  });

  it('CONTROL-C9CD79339926 "Refresh live intel" re-checks the drive, the traffic and the weather for that plan and reloads the page', async () => {
    const refreshing = deferred<ActionResult>();
    io.refreshDeparturePlan.mockImplementationOnce(() => refreshing.promise);
    const buttons = allByName(screen(), t('tripIntel.refreshLiveIntel'), 'button');
    expect(buttons).toHaveLength(2);

    const running = click(buttons[0]);
    await settle();
    expect(allByName(screen(), t('tripIntel.refreshLiveIntel')).map((button) => button.props.disabled)).toEqual([true, false]);
    refreshing.resolve({ ok: true });
    await running;

    expect(io.driveEstimate).toHaveBeenCalledWith({ lat: 47.25, lng: -122.44 }, { lat: 47.61, lng: -122.34 });
    expect(io.fetchForecast).toHaveBeenCalledWith(47.61, -122.34, 7);
    expect(io.refreshDeparturePlan.mock.calls).toEqual([[{
      id: 'departure-1', driveSeconds: 2400, trafficFactor: 1.5, weatherDelayMinutes: 9, weatherSummary: RAIN,
    }]]);
    expect(h.toasts.success).toEqual([t('tripIntelModule.updatedWithLiveTrafficWeather')]);
    expect(io.refreshes).toBe(1);
    expect(allByName(screen(), t('tripIntel.refreshLiveIntel'))[0].props.disabled).toBe(false);
  });

  it('a refresh the server refuses says why and leaves the button ready', async () => {
    io.refreshDeparturePlan.mockResolvedValueOnce({ ok: false, error: 'Departure plan not found.' });
    await click(allByName(screen(), t('tripIntel.refreshLiveIntel'))[1]);
    expect(io.refreshDeparturePlan.mock.calls[0][0]).toMatchObject({ id: 'departure-2' });
    expect(h.toasts).toEqual({ success: [], error: ['Departure plan not found.'] });
    expect(io.refreshes).toBe(0);
    expect(allByName(screen(), t('tripIntel.refreshLiveIntel'))[1].props.disabled).toBe(false);
  });

  it('a refresh keeps the stored weather when the forecast cannot be fetched', async () => {
    io.fetchForecast.mockRejectedValueOnce(new Error('timeout'));
    props = { ...props, departurePlans: [{ ...DEPARTURE, weatherDelayMinutes: 4, weatherSummary: '🌫️ Fog, 55°/47°' }] };
    await click(byName(screen(), t('tripIntel.refreshLiveIntel')));
    expect(io.refreshDeparturePlan.mock.calls).toEqual([[{
      id: 'departure-1', driveSeconds: 2400, trafficFactor: 1.5, weatherDelayMinutes: 4, weatherSummary: '🌫️ Fog, 55°/47°',
    }]]);
    expect(h.toasts).toEqual({ success: [t('tripIntelModule.updatedWithLiveTrafficWeather')], error: [] });
    expect(io.refreshes).toBe(1);
  });

  it('a refresh that never reaches the server says so and gives the button back', async () => {
    io.refreshDeparturePlan.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await click(allByName(screen(), t('tripIntel.refreshLiveIntel'))[0]);
    expect(h.toasts).toEqual({ success: [], error: [t('tripIntelModule.networkProblemPleaseTryAgain')] });
    expect(allByName(screen(), t('tripIntel.refreshLiveIntel'))[0].props.disabled).toBe(false);
    expect(io.refreshes).toBe(0);
  });

  it('CONTROL-A1884CB366C9 Remove on a saved departure deletes that plan and reloads the page', async () => {
    const deleting = deferred<ActionResult>();
    io.deleteDeparturePlan.mockImplementationOnce(() => deleting.promise);
    const buttons = allByName(screen(), t('tripIntel.remove'), 'button');

    const running = click(buttons[1]);
    await settle();
    expect(allByName(screen(), t('tripIntel.remove')).map((button) => button.props.disabled)).toEqual([false, true, false, false]);
    deleting.resolve({ ok: true });
    await running;

    expect(io.confirms).toEqual([{ title: 'Delete “Recital”?', body: t('confirm.cannotBeUndone') }]);
    expect(io.deleteDeparturePlan.mock.calls).toEqual([[{ id: 'departure-2' }]]);
    expect(io.deleteTripPlan).not.toHaveBeenCalled();
    expect(h.toasts.success).toEqual([t('tripIntelModule.removed')]);
    expect(io.refreshes).toBe(1);
  });

  it('a saved departure that could not be removed says why and stays', async () => {
    io.deleteDeparturePlan.mockResolvedValueOnce({ ok: false, error: 'Could not remove that reminder.' });
    await click(allByName(screen(), t('tripIntel.remove'))[0]);
    expect(io.deleteDeparturePlan.mock.calls).toEqual([[{ id: 'departure-1' }]]);
    expect(h.toasts).toEqual({ success: [], error: ['Could not remove that reminder.'] });
    expect(io.refreshes).toBe(0);
    expect(allByName(screen(), t('tripIntel.remove'))[0].props.disabled).toBe(false);
  });

  it('a saved departure is kept when the question "Delete?" is answered no', async () => {
    h.confirmAnswer = false;
    await click(allByName(screen(), t('tripIntel.remove'))[0]);
    expect(io.confirms).toEqual([{ title: 'Delete “Dinner at the market”?', body: t('confirm.cannotBeUndone') }]);
    expect(io.deleteDeparturePlan).not.toHaveBeenCalled();
    expect(h.toasts).toEqual({ success: [], error: [] });
    expect(io.refreshes).toBe(0);
  });

  it('a departure removal that never reaches the server says so and gives the button back', async () => {
    io.deleteDeparturePlan.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await click(allByName(screen(), t('tripIntel.remove'))[0]);
    expect(h.toasts).toEqual({ success: [], error: [t('tripIntelModule.networkProblemPleaseTryAgain')] });
    expect(allByName(screen(), t('tripIntel.remove'))[0].props.disabled).toBe(false);
    expect(io.refreshes).toBe(0);
  });
});
