// components/moments/moments-view.tsx — /dashboard/moments. The page reads the
// family's next calendar events and lays out a prep checklist under each one:
// a tick box per step, an "Add N" button that puts the step's shopping on the
// grocery list, a "Remind" button that turns the step into a reminder, and a
// chevron link into the module that owns the step. With nothing coming up it
// offers the Calendar instead, and when the saved departure plans could not be
// read it says so with a retry.
//
// The REAL MomentsView, rendered with tests/helpers/module-harness.tsx. Only
// module boundaries are replaced: the server actions, the router, next/link,
// the realtime hook (its list is the screen), the Supabase client (the
// forecast hook's read, against an empty in-memory database), app context,
// toast, the locale provider and the page chrome.
import { createElement, type FunctionComponent, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { createInMemorySupabase } from './helpers/in-memory-supabase';
import { HOUSEHOLD_DEFAULTS } from './helpers/household-fixtures';
import { byName, click, has, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const spy = vi.hoisted(() => ({
  refresh: vi.fn(),
  save: vi.fn(),
  addGroceries: vi.fn(),
  removeGroceries: vi.fn(),
  remind: vi.fn(),
  // The toast's action button, as the real toast renders it next to the message.
  actions: [] as { message: string; label: string; onClick: () => void }[],
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).realtimeQueryModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/states', async () => (await import('./helpers/module-harness')).ui);
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: spy.refresh, push: vi.fn(), replace: vi.fn() }) }));
vi.mock('@/components/ui/toast', () => ({
  useToast: () => ({
    success: (message: string, action?: { label: string; onClick: () => void }) => {
      h.toasts.success.push(message);
      if (action) spy.actions.push({ message, ...action });
    },
    error: (message: string) => { h.toasts.error.push(message); },
  }),
}));
vi.mock('@/app/(app)/dashboard/moment-actions', () => ({
  setMomentPrepDoneAction: spy.save,
  addMomentGroceryAction: spy.addGroceries,
  removeMomentGroceryAction: spy.removeGroceries,
  createMomentReminderAction: spy.remind,
}));

const { MomentsView } = await import('@/components/moments/moments-view');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
type Props = NonNullable<Parameters<typeof MomentsView>[0]>;

const NOW = new Date('2026-10-10T15:00:00Z');
// A soccer game on Monday afternoon: sports, with a place, so its card holds
// leave-by (Remind), the forecast (link), the kit (Remind), the snacks (Add 3)
// and photos (Remind).
const GAME = {
  id: 'evt-soccer', family_id: h.app.familyId, title: 'Soccer game', category: 'sports', location: 'Riverside Park',
  starts_at: '2026-10-12T17:00:00.000Z', ends_at: null, all_day: false, description: null,
};
const LEAVE = 'Leave by';
const PACK = 'Pack kit, water & cleats';
const SNACKS = 'Add team snacks to Grocery';
const FORECAST = 'Check the forecast';
const PHOTOS = 'Capture a few photos';

let props: Props;
const screen = () => render(h.hooks, createElement(MomentsView as FunctionComponent<Props>, props));

/** The tick box of the step whose label starts with `label`. */
function box(tree: ReactNode, label: string): Node {
  const found = nodes(tree).find((node) => node.type === 'button'
    && /^Mark "/.test(String(node.props['aria-label'] ?? '')) && String(node.props['aria-label']).includes(`"${label}`));
  if (!found) throw new Error(`no tick box for ${label}`);
  return found;
}
/** The row (li) of the step whose label starts with `label`. */
function row(tree: ReactNode, label: string): Node {
  const found = nodes(tree).find((node) => node.type === 'li' && nodes(node.props.children as ReactNode).some((child) => child.type === 'p' && text(child).startsWith(label)));
  if (!found) throw new Error(`no row for ${label}`);
  return found;
}
/** A button inside a step's row, by the text the user reads on it. */
function rowButton(tree: ReactNode, label: string, name: RegExp): Node {
  const found = nodes(row(tree, label).props.children as ReactNode).find((node) => node.type === 'button' && name.test(text(node).trim()));
  if (!found) throw new Error(`no ${String(name)} in the ${label} row`);
  return found;
}
const count = (tree: ReactNode) => nodes(tree).find((node) => node.type === 'span' && /^(\d+\/\d+|Ready)$/.test(text(node)));
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  resetHookSlots(h.hooks);
  const db = createInMemorySupabase({ defaults: HOUSEHOLD_DEFAULTS });
  db.seed('calendar_events', [GAME]);
  h.db = db;
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.timeZone = 'UTC';
  h.app.members = [];
  spy.actions = [];
  for (const fn of [spy.refresh, spy.save, spy.addGroceries, spy.removeGroceries, spy.remind]) fn.mockReset();
  spy.save.mockResolvedValue({ ok: true });
  spy.addGroceries.mockResolvedValue({ ok: true, added: 3, ids: ['g1', 'g2', 'g3'] });
  spy.removeGroceries.mockResolvedValue({ ok: true });
  spy.remind.mockResolvedValue({ ok: true });
  props = { savedTicks: {}, prepFailed: false };
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('the departure-plans warning', () => {
  it('"Try again" on the departure-plans warning re-runs the page so the saved plans are read again', async () => {
    props = { ...props, departuresFailed: true };
    const tree = screen();
    const alert = nodes(tree).find((node) => node.props.role === 'alert');
    expect(alert).toBeDefined();
    expect(text(alert!)).toContain(t('momentsView.couldNotCheckSavedDeparturePlans'));
    const retry = nodes(alert!.props.children as ReactNode).find((node) => node.type === 'button');
    expect(retry).toBeDefined();
    expect(text(retry!)).toBe('Try again');
    expect(retry!.props.type).toBe('button');

    await click(retry!);
    expect(spy.refresh).toHaveBeenCalledTimes(1);
    // Nothing was written on the way: a retry is a re-read.
    expect(spy.save).not.toHaveBeenCalled();
  });

  it('shows no departure warning and no retry when the plans were read', () => {
    const tree = screen();
    expect(has(tree, t('momentsView.couldNotCheckSavedDeparturePlans'))).toBe(false);
    expect(nodes(tree).some((node) => node.props.role === 'alert')).toBe(false);
  });
});

describe('nothing coming up', () => {
  it('"Open Calendar" on the empty page links to the family calendar', () => {
    h.db = createInMemorySupabase({ defaults: HOUSEHOLD_DEFAULTS });
    const tree = screen();
    expect(has(tree, t('moments.nothingOnTheHorizon'))).toBe(true);
    const link = byName(tree, 'Open Calendar', 'a');
    expect(link.props.href).toBe('/dashboard/calendar');
    expect(link.props.className).toContain('btn-cta');
    // No moment cards, so no tick boxes.
    expect(nodes(tree).some((node) => /^Mark "/.test(String(node.props['aria-label'] ?? '')))).toBe(false);
  });
});

describe('a moment card', () => {
  it('lays out the game\'s prep steps under its title with a 0/5 count', () => {
    const tree = screen();
    expect(has(tree, 'Soccer game')).toBe(true);
    expect(has(tree, 'Riverside Park')).toBe(true);
    for (const label of [LEAVE, FORECAST, PACK, SNACKS, PHOTOS]) expect(row(tree, label)).toBeDefined();
    expect(text(count(tree)!)).toBe('0/5');
  });

  it('the tick box marks a step done, saves only that step, and unticks it on a second tap', async () => {
    let tree = screen();
    const pack = box(tree, PACK);
    expect(pack.props.type).toBe('button');
    expect(pack.props['aria-label']).toBe(`Mark "${PACK}" done`);
    expect(pack.props['aria-pressed']).toBe(false);

    await click(pack);
    expect(spy.save).toHaveBeenCalledTimes(1);
    expect(spy.save).toHaveBeenCalledWith({ eventId: 'evt-soccer', stepId: 'pack', done: true });
    tree = screen();
    expect(box(tree, PACK).props['aria-pressed']).toBe(true);
    expect(box(tree, PACK).props['aria-label']).toBe(`Mark "${PACK}" not done`);
    expect(text(count(tree)!)).toBe('1/5');

    await click(box(tree, PACK));
    expect(spy.save).toHaveBeenLastCalledWith({ eventId: 'evt-soccer', stepId: 'pack', done: false });
    tree = screen();
    expect(box(tree, PACK).props['aria-pressed']).toBe(false);
    expect(text(count(tree)!)).toBe('0/5');
  });

  it('the tick box puts the step back and shows the server\'s reason when the save fails', async () => {
    spy.save.mockResolvedValueOnce({ ok: false, error: 'Preferences are busy' });
    await click(box(screen(), PACK));
    const tree = screen();
    expect(box(tree, PACK).props['aria-pressed']).toBe(false);
    expect(text(count(tree)!)).toBe('0/5');
    expect(h.toasts.error).toEqual(['Preferences are busy']);
  });

  it('a tick saved earlier shows as done when the page opens', () => {
    props = { savedTicks: { 'evt-soccer': ['photo'] }, prepFailed: false };
    const tree = screen();
    expect(box(tree, PHOTOS).props['aria-pressed']).toBe(true);
    expect(text(count(tree)!)).toBe('1/5');
  });

  it('"Add 3" puts the snacks on the grocery list, waits while it runs, ticks the step and offers Undo', async () => {
    const add = deferred<{ ok: boolean; added: number; ids: string[] }>();
    spy.addGroceries.mockReturnValueOnce(add.promise);
    let tree = screen();
    const button = rowButton(tree, SNACKS, /^Add 3$/);
    expect(button.props.type).toBe('button');
    expect(button.props.disabled).toBe(false);

    const running = (button.props.onClick as () => Promise<void>)();
    expect(spy.addGroceries).toHaveBeenCalledWith({
      familyId: h.app.familyId, items: ['Water bottles', 'Orange slices', 'Granola bars'],
    });
    tree = screen();
    expect(rowButton(tree, SNACKS, /^Add 3$/).props.disabled).toBe(true);

    add.resolve({ ok: true, added: 3, ids: ['g1', 'g2', 'g3'] });
    await running;
    await settle();
    tree = screen();
    expect(rowButton(tree, SNACKS, /^Add 3$/).props.disabled).toBe(false);
    expect(h.toasts.success).toEqual(['Added 3 to your grocery list']);
    expect(spy.save).toHaveBeenCalledWith({ eventId: 'evt-soccer', stepId: 'shop', done: true });
    expect(box(tree, SNACKS).props['aria-pressed']).toBe(true);
    expect(spy.actions.map((a) => a.label)).toEqual(['Undo']);

    spy.actions[0].onClick();
    await settle();
    expect(spy.removeGroceries).toHaveBeenCalledWith({ ids: ['g1', 'g2', 'g3'] });
  });

  it('"Add 3" says "Already on your list" and still ticks the step when nothing new was added', async () => {
    spy.addGroceries.mockResolvedValueOnce({ ok: true, added: 0, ids: [] });
    await click(rowButton(screen(), SNACKS, /^Add 3$/));
    expect(h.toasts.success).toEqual([t('momentsView.alreadyOnYourList')]);
    expect(spy.actions).toEqual([]);
    expect(box(screen(), SNACKS).props['aria-pressed']).toBe(true);
  });

  it('"Add 3" shows the server\'s reason and leaves the step unticked when the add fails', async () => {
    spy.addGroceries.mockResolvedValueOnce({ ok: false, error: 'Could not open your grocery list' });
    await click(rowButton(screen(), SNACKS, /^Add 3$/));
    expect(h.toasts.error).toEqual(['Could not open your grocery list']);
    expect(h.toasts.success).toEqual([]);
    expect(spy.save).not.toHaveBeenCalled();
    const tree = screen();
    expect(box(tree, SNACKS).props['aria-pressed']).toBe(false);
    expect(rowButton(tree, SNACKS, /^Add 3$/).props.disabled).toBe(false);
  });

  it('"Remind" on the leave-by step sets a reminder at the leave time, waits while it runs and ticks the step', async () => {
    const reply = deferred<{ ok: boolean }>();
    spy.remind.mockReturnValueOnce(reply.promise);
    let tree = screen();
    const button = rowButton(tree, LEAVE, /Remind$/);
    expect(button.props.type).toBe('button');
    expect(text(button).trim()).toBe(t('momentsView.remind'));

    const running = (button.props.onClick as () => Promise<void>)();
    // Sports buffer: 35 minutes before the 17:00 kick-off.
    expect(spy.remind).toHaveBeenCalledWith({
      familyId: h.app.familyId, title: 'Leave for Soccer game', remindAtISO: '2026-10-12T16:25:00.000Z', eventId: 'evt-soccer',
    });
    tree = screen();
    expect(rowButton(tree, LEAVE, /Remind$/).props.disabled).toBe(true);

    reply.resolve({ ok: true });
    await running;
    await settle();
    tree = screen();
    expect(rowButton(tree, LEAVE, /Remind$/).props.disabled).toBe(false);
    expect(h.toasts.success).toEqual([t('momentsView.reminderSet')]);
    expect(spy.save).toHaveBeenCalledWith({ eventId: 'evt-soccer', stepId: 'leave-by', done: true });
    expect(box(tree, LEAVE).props['aria-pressed']).toBe(true);
  });

  it('"Remind" on the packing step fires the night before, and a refused reminder shows why and ticks nothing', async () => {
    spy.remind.mockResolvedValueOnce({ ok: false, error: 'Could not set that reminder' });
    await click(rowButton(screen(), PACK, /Remind$/));
    // Packing: 14 hours before the 17:00 start.
    expect(spy.remind).toHaveBeenCalledWith({
      familyId: h.app.familyId, title: 'Pack for Soccer game', remindAtISO: '2026-10-12T03:00:00.000Z', eventId: 'evt-soccer',
    });
    expect(h.toasts.error).toEqual(['Could not set that reminder']);
    expect(spy.save).not.toHaveBeenCalled();
    expect(box(screen(), PACK).props['aria-pressed']).toBe(false);
  });

  it('the chevron on the forecast step links to Weather, named for the step', () => {
    const tree = screen();
    const link = nodes(row(tree, FORECAST).props.children as ReactNode).find((node) => node.type === 'a');
    expect(link).toBeDefined();
    expect(link!.props.href).toBe('/dashboard/weather');
    expect(link!.props['aria-label']).toBe(`Open: ${FORECAST}`);
    expect(byName(tree, `Open: ${FORECAST}`, 'a')).toBe(link);
  });
});

describe('taps that overlap', () => {
  it('Undo after "Add 3" takes the snacks off the list and unticks the step it ticked', async () => {
    await click(rowButton(screen(), SNACKS, /^Add 3$/));
    expect(box(screen(), SNACKS).props['aria-pressed']).toBe(true);
    expect(spy.actions.map((a) => a.label)).toEqual(['Undo']);

    spy.actions[0].onClick();
    await settle();
    await settle();
    expect(spy.removeGroceries).toHaveBeenCalledWith({ ids: ['g1', 'g2', 'g3'] });
    // The tick "Add 3" made is taken back with the items: saved and on screen.
    expect(spy.save).toHaveBeenLastCalledWith({ eventId: 'evt-soccer', stepId: 'shop', done: false });
    const tree = screen();
    expect(box(tree, SNACKS).props['aria-pressed']).toBe(false);
    expect(text(count(tree)!)).toBe('0/5');
  });

  it('a step ticked while "Add 3" is still running stays ticked when the add lands', async () => {
    const add = deferred<{ ok: boolean; added: number; ids: string[] }>();
    spy.addGroceries.mockReturnValueOnce(add.promise);
    const running = (rowButton(screen(), SNACKS, /^Add 3$/).props.onClick as () => Promise<void>)();

    // Meanwhile the family ticks the kit.
    await click(box(screen(), PACK));
    expect(box(screen(), PACK).props['aria-pressed']).toBe(true);

    add.resolve({ ok: true, added: 3, ids: ['g1', 'g2', 'g3'] });
    await running;
    await settle();
    const tree = screen();
    expect(spy.save.mock.calls.map(([input]) => input)).toEqual([
      { eventId: 'evt-soccer', stepId: 'pack', done: true },
      { eventId: 'evt-soccer', stepId: 'shop', done: true },
    ]);
    expect(box(tree, PACK).props['aria-pressed']).toBe(true);
    expect(box(tree, SNACKS).props['aria-pressed']).toBe(true);
    expect(text(count(tree)!)).toBe('2/5');
  });

  it('a failed tick puts back only its own step, not one ticked while it was saving', async () => {
    const first = deferred<{ ok: boolean; error?: string }>();
    spy.save.mockReturnValueOnce(first.promise);
    const running = (box(screen(), PACK).props.onClick as () => Promise<void>)();

    await click(box(screen(), PHOTOS));
    first.resolve({ ok: false, error: 'Preferences are busy' });
    await running;
    await settle();
    const tree = screen();
    expect(h.toasts.error).toEqual(['Preferences are busy']);
    expect(box(tree, PACK).props['aria-pressed']).toBe(false);
    expect(box(tree, PHOTOS).props['aria-pressed']).toBe(true);
    expect(text(count(tree)!)).toBe('1/5');
  });
});
