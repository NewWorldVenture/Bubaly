// components/modules/dining-module.tsx — Dining Out. Four tiles, the family's
// saved places (each with a heart), its recent visits, and two dialogs: "Add a
// place" and "Log a visit". Every control is driven here the way a user would:
// click, type, pick, submit; and the outcome is read from the server action's
// arguments, the toasts, the route refresh and the screen.
//
// The REAL DiningModule, rendered with tests/helpers/module-harness.tsx. Only
// module boundaries are replaced: the three server actions, the router, the
// toast, the locale provider and the UI primitives (plain host elements).
// `useTransition` is the one hook given a pending flag, so the busy state of a
// heart and of a submit button can be read while the action is in flight.
//
// The lists and the tiles are server-rendered props: a save calls
// router.refresh(), and the page re-reads. So "what the screen shows after a
// write" is, for this component, the refresh it asked for, the dialog it
// closed, the form it emptied — and the new props drawn when they arrive.
//
// The family lives in New York and the machine running this does not have to:
// a visit is dated, and stamped 7 PM, on the family's clock.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { byName, change, click, has, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import type { DiningRow, DiningStats } from '@/components/modules/dining-module';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const tx = vi.hoisted(() => ({ pending: false }));
const router = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn() }));
const actions = vi.hoisted(() => ({ toggleFavoriteAction: vi.fn(), addRestaurantAction: vi.fn(), logVisitAction: vi.fn() }));

vi.mock('react', async (original) => ({
  ...(await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks),
  // A transition that is pending for as long as what it started is running.
  useTransition: () => [tx.pending, (run: () => unknown) => {
    tx.pending = true;
    return Promise.resolve(run()).finally(() => { tx.pending = false; });
  }],
}));
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('@/app/(app)/dashboard/dining/actions', () => actions);
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);

const { DiningModule } = await import('@/components/modules/dining-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);

const place = (id: string, name: string, extra: Partial<DiningRow> = {}): DiningRow => ({
  id, name, kind: 'restaurant', cuisine: null, category: null, price_level: null, rating: null, distance_km: null,
  is_favorite: false, amount_cents: null, item_count: null, visited_at: null, ...extra,
});

const LUIGIS = place('place-1', "Luigi's", { cuisine: 'Italian', price_level: 3, rating: 4.6 });
const GREENS = place('place-2', 'Green Bowl', { category: 'Healthy', price_level: 1, is_favorite: true });
// Eaten at 22:30 on the 14th in New York, which is already the 15th in UTC and
// in Tokyo: only the family's clock says "Oct 14".
const TACOS = place('visit-1', 'Taco Stand', { kind: 'visit', amount_cents: 6420, item_count: 5, visited_at: '2026-10-15T02:30:00.000Z' });

const STATS: DiningStats = { favorites: 7, visits30d: 12, spend30dCents: 84050, avgRating: 4.3 };

let props: { restaurants: DiningRow[]; visits: DiningRow[]; stats: DiningStats };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  // 22:30 on Wednesday 14 October 2026 in New York; the 15th in UTC and Tokyo.
  vi.setSystemTime(new Date('2026-10-15T02:30:00.000Z'));
  resetHookSlots(h.hooks);
  tx.pending = false;
  h.timeZone = 'America/New_York';
  h.toasts = { success: [], error: [] };
  router.refresh.mockReset();
  router.push.mockReset();
  actions.toggleFavoriteAction.mockReset().mockResolvedValue({ ok: true });
  actions.addRestaurantAction.mockReset().mockResolvedValue({ ok: true });
  actions.logVisitAction.mockReset().mockResolvedValue({ ok: true });
  props = { restaurants: [LUIGIS, GREENS], visits: [TACOS], stats: STATS };
});
afterEach(() => { vi.useRealTimers(); });

const show = (): ReactNode => render(h.hooks, createElement(DiningModule, props));

const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
function dialog(tree: ReactNode, title: string): Node {
  const found = dialogs(tree).filter((node) => node.props['aria-label'] === title);
  expect(found).toHaveLength(1);
  return found[0];
}
function formIn(scope: Node): Node {
  const forms = nodes(scope).filter((node) => node.type === 'form');
  expect(forms).toHaveLength(1);
  return forms[0];
}
/** The one control inside the <label> that reads exactly `label`. */
function field(scope: ReactNode, label: string, type: 'input' | 'select' = 'input'): Node {
  const labels = nodes(scope).filter((node) => node.type === 'label' && text(node).startsWith(label)
    && (node.props.children as ReactNode[])[0] === label);
  expect(labels).toHaveLength(1);
  const controls = nodes(labels[0]).filter((node) => node.type === type);
  expect(controls).toHaveLength(1);
  return controls[0];
}
/** Submit as the browser does: the form's own handler, with a cancellable event. */
async function send(formNode: Node): Promise<{ prevented: number }> {
  const event = { prevented: 0, preventDefault() { event.prevented += 1; } };
  await (formNode.props.onSubmit as (e: unknown) => unknown)(event);
  await settle();
  return event;
}
function submitButton(formNode: Node, name: string): Node {
  const button = byName(formNode, name, 'button');
  expect(button.props.type).toBe('submit');
  // The only submit in the form, so Enter and this button are the same act.
  expect(nodes(formNode).filter((node) => node.type === 'button' && node.props.type === 'submit')).toEqual([button]);
  return button;
}
/** A promise the test settles when it chooses, as a slow server would. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}
const iconClass = (button: Node) => nodes(button.props.children as ReactNode).map((icon) => String(icon.props.className ?? '')).join(' ');

async function openAdd(): Promise<Node> {
  await click(byName(show(), new RegExp(`${t('dining.addPlace')}$`), 'button'));
  return dialog(show(), t('dining.addAPlace'));
}
async function openLog(): Promise<Node> {
  await click(byName(show(), new RegExp(`${t('dining.logVisit')}$`), 'button'));
  return dialog(show(), t('dining.logAVisit'));
}

describe('what the page shows', () => {
  it('draws the four tiles, each saved place and each visit on the family\'s day', () => {
    const tree = show();

    expect(has(tree, t('dining.diningOut'))).toBe(true);
    expect(has(tree, `7${t('diningModule.stat.favorites')}`)).toBe(true);
    expect(has(tree, `12${t('diningModule.stat.visits30d')}`)).toBe(true);
    expect(has(tree, `$840.50${t('diningModule.stat.spend30d')}`)).toBe(true);
    expect(has(tree, `4.3${t('diningModule.stat.avgRating')}`)).toBe(true);
    expect(has(tree, "Luigi's")).toBe(true);
    expect(has(tree, 'Italian · $$$')).toBe(true);
    expect(has(tree, 'Healthy · $')).toBe(true);
    expect(has(tree, 'Taco Stand')).toBe(true);
    expect(has(tree, 'Oct 14, 2026')).toBe(true);
    expect(has(tree, 'Oct 15, 2026')).toBe(false);
    expect(has(tree, '$64.20')).toBe(true);
    expect(dialogs(tree)).toHaveLength(0);
  });

  it('shows a dash, never a zero, for a tile whose figure is unknown', () => {
    props.stats = { favorites: null, visits30d: null, spend30dCents: null, avgRating: null };
    const tree = show();

    expect(has(tree, `—${t('diningModule.stat.favorites')}`)).toBe(true);
    expect(has(tree, `—${t('diningModule.stat.visits30d')}`)).toBe(true);
    expect(has(tree, `—${t('diningModule.stat.spend30d')}`)).toBe(true);
    expect(has(tree, `—${t('diningModule.stat.avgRating')}`)).toBe(true);
  });

  it('labels a saved place\'s distance in the unit it is stored in, kilometres', () => {
    // dining_out.distance_km: 3.2 is 3.2 km, which is about two miles.
    props.restaurants = [place('place-9', 'Far Diner', { distance_km: 3.2 })];
    const tree = show();

    expect(has(tree, '3.2 km')).toBe(true);
    expect(has(tree, '3.2 mi')).toBe(false);
  });

  it('counts a visit\'s items in words that agree with the number', () => {
    props.visits = [
      place('visit-8', 'Espresso Bar', { kind: 'visit', item_count: 1 }),
      TACOS,
    ];
    const tree = show();

    expect(has(tree, '1 item')).toBe(true);
    expect(has(tree, '1 items')).toBe(false);
    expect(has(tree, 'Oct 14, 2026 · 5 items')).toBe(true);
  });

  it('says so when there are no saved places and no visits', () => {
    props = { restaurants: [], visits: [], stats: STATS };
    const tree = show();

    expect(has(tree, t('dining.noSavedRestaurantsYetAddPlaces'))).toBe(true);
    expect(has(tree, t('dining.noDiningOutHistoryYetLog'))).toBe(true);
  });
});

describe('the heart on a saved place', () => {
  it('the heart button favorites a place that is not one, then shows it filled when the page re-reads', async () => {
    const heart = byName(show(), "Favorite Luigi's", 'button');
    expect(iconClass(heart)).not.toContain('fill-rose-500');

    await click(heart);

    expect(actions.toggleFavoriteAction.mock.calls).toEqual([['place-1', true]]);
    expect(router.refresh).toHaveBeenCalledTimes(1);
    expect(h.toasts.error).toEqual([]);

    // The refresh the component asked for brings the new row.
    props.restaurants = [{ ...LUIGIS, is_favorite: true }, GREENS];
    const after = byName(show(), "Unfavorite Luigi's", 'button');
    expect(iconClass(after)).toContain('fill-rose-500');
    expect(after.props.disabled).toBe(false);
  });

  it('the heart button un-favorites a place that is one', async () => {
    const heart = byName(show(), 'Unfavorite Green Bowl', 'button');
    expect(iconClass(heart)).toContain('fill-rose-500');

    await click(heart);

    expect(actions.toggleFavoriteAction.mock.calls).toEqual([['place-2', false]]);
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it('the heart button spins and is disabled while its own save is in flight, and the other hearts are not', async () => {
    const slow = deferred<{ ok: true }>();
    actions.toggleFavoriteAction.mockReturnValue(slow.promise);

    await click(byName(show(), "Favorite Luigi's", 'button'));

    const busy = show();
    const mine = byName(busy, "Favorite Luigi's", 'button');
    expect(mine.props.disabled).toBe(true);
    expect(iconClass(mine)).toContain('animate-spin');
    const other = byName(busy, 'Unfavorite Green Bowl', 'button');
    expect(other.props.disabled).toBe(false);
    expect(iconClass(other)).not.toContain('animate-spin');
    expect(router.refresh).not.toHaveBeenCalled();

    slow.resolve({ ok: true });
    await settle();

    const done = byName(show(), "Favorite Luigi's", 'button');
    expect(done.props.disabled).toBe(false);
    expect(iconClass(done)).not.toContain('animate-spin');
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it('the heart button shows the server\'s reason when the save is refused, and does not re-read', async () => {
    actions.toggleFavoriteAction.mockResolvedValue({ ok: false, error: 'Could not update that restaurant.' });

    await click(byName(show(), "Favorite Luigi's", 'button'));

    expect(h.toasts.error).toEqual(['Could not update that restaurant.']);
    expect(router.refresh).not.toHaveBeenCalled();
    const after = byName(show(), "Favorite Luigi's", 'button');
    expect(after.props.disabled).toBe(false);
    expect(iconClass(after)).not.toContain('animate-spin');
  });
});

describe('Add place', () => {
  it('the Add place button opens the "Add a place" dialog with an empty form', async () => {
    expect(dialogs(show())).toHaveLength(0);

    const box = await openAdd();

    expect(dialogs(show())).toHaveLength(1);
    expect(field(box, t('dining.name')).props.value).toBe('');
    expect(field(box, t('dining.cuisine')).props.value).toBe('');
    expect(field(box, t('dining.price'), 'select').props.value).toBe('2');
    expect(field(box, t('dining.rating')).props.value).toBe('');
  });

  it('the dialog\'s own close (X, Escape, backdrop) closes "Add a place"', async () => {
    const box = await openAdd();

    (box.props.onClose as () => void)();

    expect(dialogs(show())).toHaveLength(0);
    expect(actions.addRestaurantAction).not.toHaveBeenCalled();
  });

  it('the Cancel button closes "Add a place" without saving', async () => {
    const box = await openAdd();
    const cancel = byName(formIn(box), t('dining.cancel'), 'button');
    expect(cancel.props.type).toBe('button');

    await click(cancel);

    expect(dialogs(show())).toHaveLength(0);
    expect(actions.addRestaurantAction).not.toHaveBeenCalled();
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it('the Name field is the place\'s name as typed', async () => {
    await openAdd();
    const name = field(dialog(show(), t('dining.addAPlace')), t('dining.name'));
    expect(name.props.placeholder).toBe(t('diningModule.nonnaSTrattoria'));

    change(name, '  Casa Oaxaca ');
    expect(field(dialog(show(), t('dining.addAPlace')), t('dining.name')).props.value).toBe('  Casa Oaxaca ');
    await send(formIn(dialog(show(), t('dining.addAPlace'))));

    expect(actions.addRestaurantAction.mock.calls).toEqual([[{ name: '  Casa Oaxaca ', cuisine: undefined, priceLevel: 2, rating: undefined }]]);
    // The toast names it without the stray spaces.
    expect(h.toasts.success).toEqual([t('dining.nameSaved', { name: 'Casa Oaxaca' })]);
  });

  it('the Cuisine field is saved with the place', async () => {
    await openAdd();
    change(field(dialog(show(), t('dining.addAPlace')), t('dining.name')), 'Casa Oaxaca');
    const cuisine = field(dialog(show(), t('dining.addAPlace')), t('dining.cuisine'));
    expect(cuisine.props.placeholder).toBe(t('dining.italian'));

    change(cuisine, 'Oaxacan');
    expect(field(dialog(show(), t('dining.addAPlace')), t('dining.cuisine')).props.value).toBe('Oaxacan');
    await send(formIn(dialog(show(), t('dining.addAPlace'))));

    expect(actions.addRestaurantAction.mock.calls[0][0]).toMatchObject({ name: 'Casa Oaxaca', cuisine: 'Oaxacan' });
  });

  it('the Price select offers $ to $$$$ and saves the level picked', async () => {
    await openAdd();
    change(field(dialog(show(), t('dining.addAPlace')), t('dining.name')), 'Casa Oaxaca');
    const price = field(dialog(show(), t('dining.addAPlace')), t('dining.price'), 'select');
    const options = nodes(price.props.children as ReactNode).filter((node) => node.type === 'option');
    expect(options.map((option) => [option.props.value, text(option)])).toEqual([['1', '$'], ['2', '$$'], ['3', '$$$'], ['4', '$$$$']]);

    change(price, '4');
    expect(field(dialog(show(), t('dining.addAPlace')), t('dining.price'), 'select').props.value).toBe('4');
    await send(formIn(dialog(show(), t('dining.addAPlace'))));

    expect(actions.addRestaurantAction.mock.calls[0][0]).toMatchObject({ priceLevel: 4 });
  });

  it('the Rating field takes a number from 0 to 5 in tenths and saves it as a number', async () => {
    await openAdd();
    change(field(dialog(show(), t('dining.addAPlace')), t('dining.name')), 'Casa Oaxaca');
    const rating = field(dialog(show(), t('dining.addAPlace')), t('dining.rating'));
    expect(rating.props).toMatchObject({ type: 'number', min: '0', max: '5', step: '0.1' });

    change(rating, '3.7');
    expect(field(dialog(show(), t('dining.addAPlace')), t('dining.rating')).props.value).toBe('3.7');
    await send(formIn(dialog(show(), t('dining.addAPlace'))));

    expect(actions.addRestaurantAction.mock.calls[0][0]).toMatchObject({ rating: 3.7 });
  });

  it('the "Add a place" form saves every field, says so, closes, empties itself and asks the page to re-read', async () => {
    await openAdd();
    const box = () => dialog(show(), t('dining.addAPlace'));
    change(field(box(), t('dining.name')), 'Casa Oaxaca');
    change(field(box(), t('dining.cuisine')), 'Oaxacan');
    change(field(box(), t('dining.price'), 'select'), '3');
    change(field(box(), t('dining.rating')), '4.8');

    const event = await send(formIn(box()));

    expect(event.prevented).toBe(1);
    expect(actions.addRestaurantAction.mock.calls).toEqual([[{ name: 'Casa Oaxaca', cuisine: 'Oaxacan', priceLevel: 3, rating: 4.8 }]]);
    expect(h.toasts).toEqual({ success: [t('dining.nameSaved', { name: 'Casa Oaxaca' })], error: [] });
    expect(router.refresh).toHaveBeenCalledTimes(1);
    expect(dialogs(show())).toHaveLength(0);

    // The page re-reads and the new place is drawn.
    props.restaurants = [...props.restaurants, place('place-3', 'Casa Oaxaca', { cuisine: 'Oaxacan', price_level: 3, rating: 4.8 })];
    expect(has(show(), 'Oaxacan · $$$')).toBe(true);

    // Opened again, the form is empty.
    const again = await openAdd();
    expect(field(again, t('dining.name')).props.value).toBe('');
    expect(field(again, t('dining.cuisine')).props.value).toBe('');
    expect(field(again, t('dining.price'), 'select').props.value).toBe('2');
    expect(field(again, t('dining.rating')).props.value).toBe('');
  });

  it('the "Add a place" form shows the server\'s reason on a refusal and keeps the dialog and what was typed', async () => {
    actions.addRestaurantAction.mockResolvedValue({ ok: false, error: 'Give the place a name.' });
    await openAdd();
    change(field(dialog(show(), t('dining.addAPlace')), t('dining.name')), 'X');
    change(field(dialog(show(), t('dining.addAPlace')), t('dining.cuisine')), 'Thai');

    await send(formIn(dialog(show(), t('dining.addAPlace'))));

    expect(actions.addRestaurantAction).toHaveBeenCalledTimes(1);
    expect(h.toasts).toEqual({ success: [], error: ['Give the place a name.'] });
    expect(router.refresh).not.toHaveBeenCalled();
    const still = dialog(show(), t('dining.addAPlace'));
    expect(field(still, t('dining.name')).props.value).toBe('X');
    expect(field(still, t('dining.cuisine')).props.value).toBe('Thai');
  });

  it('the Save place button is the form\'s submit, and is busy and disabled while the save is in flight', async () => {
    const slow = deferred<{ ok: true }>();
    actions.addRestaurantAction.mockReturnValue(slow.promise);
    await openAdd();
    change(field(dialog(show(), t('dining.addAPlace')), t('dining.name')), 'Casa Oaxaca');
    const idle = submitButton(formIn(dialog(show(), t('dining.addAPlace'))), t('dining.savePlace'));
    expect(idle.props.disabled).toBe(false);

    await send(formIn(dialog(show(), t('dining.addAPlace'))));

    const busy = submitButton(formIn(dialog(show(), t('dining.addAPlace'))), t('dining.savePlace'));
    expect(busy.props.disabled).toBe(true);
    expect(busy.props['data-loading']).toBe(true);
    expect(h.toasts.success).toEqual([]);

    slow.resolve({ ok: true });
    await settle();

    expect(dialogs(show())).toHaveLength(0);
    expect(h.toasts.success).toEqual([t('dining.nameSaved', { name: 'Casa Oaxaca' })]);
  });
});

describe('Log visit', () => {
  const box = () => dialog(show(), t('dining.logAVisit'));

  it('the Log visit button opens the "Log a visit" dialog, dated today where the family is', async () => {
    expect(dialogs(show())).toHaveLength(0);

    const opened = await openLog();

    expect(dialogs(show())).toHaveLength(1);
    expect(field(opened, t('dining.restaurant')).props.value).toBe('');
    expect(field(opened, t('dining.total')).props.value).toBe('');
    expect(field(opened, t('dining.items')).props.value).toBe('');
    // The 14th in New York, though the machine's own day may be the 15th.
    expect(field(opened, t('dining.when')).props.value).toBe('2026-10-14');
  });

  it('the dialog\'s own close (X, Escape, backdrop) closes "Log a visit"', async () => {
    const opened = await openLog();

    (opened.props.onClose as () => void)();

    expect(dialogs(show())).toHaveLength(0);
    expect(actions.logVisitAction).not.toHaveBeenCalled();
  });

  it('the Cancel button closes "Log a visit" without saving', async () => {
    const opened = await openLog();
    const cancel = byName(formIn(opened), t('dining.cancel'), 'button');
    expect(cancel.props.type).toBe('button');

    await click(cancel);

    expect(dialogs(show())).toHaveLength(0);
    expect(actions.logVisitAction).not.toHaveBeenCalled();
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it('the Restaurant field is the name the visit is logged under', async () => {
    await openLog();
    const name = field(box(), t('dining.restaurant'));
    expect(name.props.placeholder).toBe(t('dining.whereDidYouEat'));

    change(name, 'Pho 88');
    expect(field(box(), t('dining.restaurant')).props.value).toBe('Pho 88');
    await send(formIn(box()));

    expect(actions.logVisitAction.mock.calls).toEqual([[
      { name: 'Pho 88', amountCents: undefined, itemCount: undefined, visitedAt: '2026-10-14T23:00:00.000Z' },
    ]]);
  });

  it('the Total field is dollars and cents, saved as whole cents', async () => {
    await openLog();
    change(field(box(), t('dining.restaurant')), 'Pho 88');
    const total = field(box(), t('dining.total'));
    expect(total.props).toMatchObject({ type: 'number', min: '0', step: '0.01' });

    // 19.99 * 100 is 1998.9999999999998 in floating point.
    change(total, '19.99');
    expect(field(box(), t('dining.total')).props.value).toBe('19.99');
    await send(formIn(box()));

    expect(actions.logVisitAction.mock.calls[0][0]).toMatchObject({ amountCents: 1999 });
  });

  it('the Items field is a whole count, saved as a number', async () => {
    await openLog();
    change(field(box(), t('dining.restaurant')), 'Pho 88');
    const items = field(box(), t('dining.items'));
    expect(items.props).toMatchObject({ type: 'number', min: '0' });

    change(items, '7');
    expect(field(box(), t('dining.items')).props.value).toBe('7');
    await send(formIn(box()));

    expect(actions.logVisitAction.mock.calls[0][0]).toMatchObject({ itemCount: 7 });
  });

  it('the When field is a date, saved as 7 PM that day on the family\'s clock', async () => {
    await openLog();
    change(field(box(), t('dining.restaurant')), 'Pho 88');
    const when = field(box(), t('dining.when'));
    expect(when.props.type).toBe('date');

    // 3 January: New York is on standard time, five hours behind UTC.
    change(when, '2026-01-03');
    expect(field(box(), t('dining.when')).props.value).toBe('2026-01-03');
    await send(formIn(box()));

    expect(actions.logVisitAction.mock.calls[0][0]).toMatchObject({ visitedAt: '2026-01-04T00:00:00.000Z' });
  });

  it('the When field, cleared, leaves the time of the visit to the server', async () => {
    await openLog();
    change(field(box(), t('dining.restaurant')), 'Pho 88');

    change(field(box(), t('dining.when')), '');
    await send(formIn(box()));

    expect(actions.logVisitAction.mock.calls).toEqual([[{ name: 'Pho 88', amountCents: undefined, itemCount: undefined, visitedAt: undefined }]]);
  });

  it('the "Log a visit" form saves every field, says so, closes, empties itself and asks the page to re-read', async () => {
    await openLog();
    change(field(box(), t('dining.restaurant')), 'Pho 88');
    change(field(box(), t('dining.total')), '48.75');
    change(field(box(), t('dining.items')), '4');
    change(field(box(), t('dining.when')), '2026-10-03');

    const event = await send(formIn(box()));

    expect(event.prevented).toBe(1);
    expect(actions.logVisitAction.mock.calls).toEqual([[
      { name: 'Pho 88', amountCents: 4875, itemCount: 4, visitedAt: '2026-10-03T23:00:00.000Z' },
    ]]);
    expect(h.toasts).toEqual({ success: [t('diningModule.visitLogged')], error: [] });
    expect(router.refresh).toHaveBeenCalledTimes(1);
    expect(dialogs(show())).toHaveLength(0);

    // The page re-reads and the visit is drawn, on the day it was logged for.
    props.visits = [place('visit-2', 'Pho 88', { kind: 'visit', amount_cents: 4875, item_count: 4, visited_at: '2026-10-03T23:00:00.000Z' }), TACOS];
    const after = show();
    expect(has(after, 'Oct 3, 2026')).toBe(true);
    expect(has(after, '$48.75')).toBe(true);

    // Opened again, the form is empty and dated today.
    const again = await openLog();
    expect(field(again, t('dining.restaurant')).props.value).toBe('');
    expect(field(again, t('dining.total')).props.value).toBe('');
    expect(field(again, t('dining.items')).props.value).toBe('');
    expect(field(again, t('dining.when')).props.value).toBe('2026-10-14');
  });

  it('the "Log a visit" form shows the server\'s reason on a refusal and keeps the dialog and what was typed', async () => {
    actions.logVisitAction.mockResolvedValue({ ok: false, error: 'Which restaurant was it?' });
    await openLog();
    change(field(box(), t('dining.restaurant')), 'P');
    change(field(box(), t('dining.total')), '12.50');

    await send(formIn(box()));

    expect(actions.logVisitAction).toHaveBeenCalledTimes(1);
    expect(h.toasts).toEqual({ success: [], error: ['Which restaurant was it?'] });
    expect(router.refresh).not.toHaveBeenCalled();
    expect(field(box(), t('dining.restaurant')).props.value).toBe('P');
    expect(field(box(), t('dining.total')).props.value).toBe('12.50');
  });

  it('the Log it button is the form\'s submit, and is busy and disabled while the save is in flight', async () => {
    const slow = deferred<{ ok: true }>();
    actions.logVisitAction.mockReturnValue(slow.promise);
    await openLog();
    change(field(box(), t('dining.restaurant')), 'Pho 88');
    const idle = submitButton(formIn(box()), t('dining.logIt'));
    expect(idle.props.disabled).toBe(false);

    await send(formIn(box()));

    const busy = submitButton(formIn(box()), t('dining.logIt'));
    expect(busy.props.disabled).toBe(true);
    expect(busy.props['data-loading']).toBe(true);
    expect(h.toasts.success).toEqual([]);

    slow.resolve({ ok: true });
    await settle();

    expect(dialogs(show())).toHaveLength(0);
    expect(h.toasts.success).toEqual([t('diningModule.visitLogged')]);
  });
});
