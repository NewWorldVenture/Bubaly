// components/modules/kitchen-dashboard.tsx — the Smart Kitchen. One screen:
// tonight's dinner and its shortcuts, the Family Food Health Score (saved as a
// daily snapshot), the week ahead, what is expiring, the leftovers the family
// logged (eaten, frozen or removed from here), and the AI Family Chef dialog.
//
// The REAL KitchenDashboard, rendered with tests/helpers/module-harness.tsx.
// The page above it is a server component that hands the screen its `data`, and
// the screen changes when a handler calls `router.refresh()`. That is modelled
// here as the page does it: the four server actions write to a small leftover
// store, and `refresh` re-derives `data.leftovers` from the rows still fresh.
// Only module boundaries are replaced: the server actions, the router, `fetch`,
// toast, confirm, the locale provider and the UI primitives.
import { existsSync } from 'node:fs';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import type { KitchenData } from '@/components/modules/kitchen-dashboard';
import type { ChefReply } from '@/lib/food/chef';
import { byName, change, click, form, has, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

type Result = { ok: true } | { ok: false; error: string };
type LeftoverInput = { name: string; sourceMeal?: string | null; quantity?: string | null; useBy?: string | null; location?: string };
type ScoreInput = { overall: number; grade: string; subScores: unknown[]; coaching: string[] };
type ChefResponse = { ok: boolean; json: () => Promise<unknown> };
type ConfirmRequest = { title: string; body?: string };

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const boundary = vi.hoisted(() => ({
  addLeftoverAction: vi.fn<(input: LeftoverInput) => Promise<Result>>(),
  updateLeftoverStatusAction: vi.fn<(input: { id: string; status: string }) => Promise<Result>>(),
  deleteLeftoverAction: vi.fn<(input: { id: string }) => Promise<Result>>(),
  snapshotFoodScoreAction: vi.fn<(input: ScoreInput) => Promise<Result>>(),
  refresh: vi.fn<() => void>(),
  confirms: [] as ConfirmRequest[],
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/ui/confirm', () => ({
  useConfirm: () => async (request: ConfirmRequest) => { boundary.confirms.push(request); return h.confirmAnswer; },
}));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: boundary.refresh }) }));
vi.mock('@/app/(app)/dashboard/kitchen/actions', () => ({
  addLeftoverAction: boundary.addLeftoverAction,
  updateLeftoverStatusAction: boundary.updateLeftoverStatusAction,
  deleteLeftoverAction: boundary.deleteLeftoverAction,
  snapshotFoodScoreAction: boundary.snapshotFoodScoreAction,
}));

const { KitchenDashboard } = await import('@/components/modules/kitchen-dashboard');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const TODAY = '2026-10-10';
const refused: Result = { ok: false, error: 'The kitchen is closed.' };

type StoredLeftover = { id: string; name: string; sourceMeal: string | null; quantity: string | null; useBy: string | null; location: string; status: string };

let store: StoredLeftover[];
let data: KitchenData;
const fetchMock = vi.fn<(url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<ChefResponse>>();

const SCORE: KitchenData['foodScore'] = {
  overall: 72, grade: 'B',
  subScores: [
    { key: 'planning', label: 'Meal Prep', score: 86, detail: '6 of 7 dinners planned' },
    { key: 'waste', label: 'Food Waste', score: 40, detail: '2 items expired' },
  ],
  coaching: ['Plan Sunday dinner.', 'Use the spinach before Tuesday.'],
  headline: 'A solid week with room to waste less.',
};

const REPLY: ChefReply = {
  message: 'Here is a calm week of dinners.',
  meals: [
    { day: 'Mon', mealType: 'dinner', dish: 'Sheet-pan gnocchi', reason: 'Soccer night, on the table in 20 minutes', quick: true, usesExpiring: false, estCostCents: 1250 },
    { day: 'Tue', mealType: 'dinner', dish: 'Spinach frittata', reason: 'Uses the spinach before it turns', quick: false, usesExpiring: true, estCostCents: null },
  ],
  groceryAdds: ['Gnocchi', 'Eggs'],
  tips: ['Roast the squash on Sunday.'],
};

function kitchen(over: Partial<KitchenData> = {}): KitchenData {
  return {
    todayKey: TODAY,
    tonight: 'Lemon chicken',
    upcoming: [],
    pantrySummary: { total: 12, expiringSoon: 2, expired: 0, lowStock: 1 },
    expiring: [],
    leftovers: [],
    leftoverNudge: null,
    leftoversMissing: false,
    leftoversUnavailable: false,
    nutritionUnavailable: false,
    groceryOpen: 0,
    recipeCount: 4,
    foodScore: SCORE,
    ...over,
  };
}

/** What the server page hands the screen for the leftovers still fresh. */
const fresh = () => store.filter((row) => row.status === 'fresh')
  .map((row) => ({ id: row.id, name: row.name, sourceMeal: row.sourceMeal, useBy: row.useBy, location: row.location }));

function seed(rows: Partial<StoredLeftover>[], over: Partial<KitchenData> = {}) {
  store = rows.map((row, index) => ({
    id: `left-${index + 1}`, name: `Leftover ${index + 1}`, sourceMeal: null, quantity: null, useBy: null, location: 'fridge', status: 'fresh', ...row,
  }));
  data = kitchen({ ...over, leftovers: fresh() });
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts = { success: [], error: [] }; h.confirmAnswer = true; h.timeZone = 'UTC';
  boundary.confirms.length = 0;
  seed([]);
  boundary.refresh.mockReset().mockImplementation(() => { data = { ...data, leftovers: fresh() }; });
  boundary.addLeftoverAction.mockReset().mockImplementation(async (input) => {
    store.push({
      id: `left-${store.length + 1}`, name: input.name, sourceMeal: input.sourceMeal ?? null, quantity: input.quantity ?? null,
      useBy: input.useBy ?? null, location: input.location ?? 'fridge', status: 'fresh',
    });
    return { ok: true };
  });
  boundary.updateLeftoverStatusAction.mockReset().mockImplementation(async ({ id, status }) => {
    store = store.map((row) => (row.id === id ? { ...row, status } : row));
    return { ok: true };
  });
  boundary.deleteLeftoverAction.mockReset().mockImplementation(async ({ id }) => {
    store = store.filter((row) => row.id !== id);
    return { ok: true };
  });
  boundary.snapshotFoodScoreAction.mockReset().mockResolvedValue({ ok: true });
  fetchMock.mockReset().mockResolvedValue({ ok: true, json: async () => ({ reply: REPLY, source: 'ai' }) });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => { vi.unstubAllGlobals(); });

const screen = () => render(h.hooks, createElement(KitchenDashboard, { data }));
const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const dialogTitles = (tree: ReactNode) => dialogs(tree).map((node) => node.props['aria-label']);
const buttons = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'button');
const byTitle = (tree: ReactNode, title: string) => buttons(tree).filter((node) => node.props.title === title);

function dialog(tree: ReactNode, title: string): Node {
  const found = dialogs(tree).find((node) => node.props['aria-label'] === title);
  if (!found) throw new Error(`no dialog titled ${title}`);
  return found;
}

/** The card (or section) that carries a heading the user reads. */
function region(tree: ReactNode, type: string, heading: string): Node {
  const found = nodes(tree).find((node) => node.type === type && has(node, heading));
  if (!found) throw new Error(`no ${type} holding ${heading}`);
  return found;
}

/** The control a Field wraps, found by the label the user reads. */
function field(tree: ReactNode, label: string): Node {
  const wrapper = nodes(tree).find((node) => node.type === 'label' && Array.isArray(node.props.children) && node.props.children[0] === label);
  if (!wrapper) throw new Error(`no field labelled ${label}`);
  const control = nodes(wrapper.props.children as ReactNode).find((node) => node.type === 'input' || node.type === 'select' || node.type === 'textarea');
  if (!control) throw new Error(`field ${label} holds no control`);
  return control;
}
const optionValues = (select: Node) => nodes(select.props.children as ReactNode).filter((node) => node.type === 'option').map((node) => node.props.value);

/** A promise the test settles, to look at the screen while a request is out. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

const leftoverSection = (tree: ReactNode) => region(tree, 'section', t('kitchenDashboard.leftovers'));
const logButton = (tree: ReactNode) => buttons(leftoverSection(tree)).filter((node) => node.props.title === undefined)[0];
const rowLines = (tree: ReactNode) => nodes(leftoverSection(tree)).filter((node) => node.type === 'p' && String(node.props.className).includes('truncate'));
/** The line each leftover row leads with, and the meal-it-came-from line under it. */
const rowTitles = (tree: ReactNode) => rowLines(tree).filter((node) => String(node.props.className).includes('font-medium')).map((node) => text(node));
const rowSources = (tree: ReactNode) => rowLines(tree).filter((node) => String(node.props.className).includes('text-muted')).map((node) => text(node));

async function openLeftoverDialog(): Promise<ReactNode> {
  await click(logButton(screen()));
  return screen();
}
async function openChef(): Promise<ReactNode> {
  await click(byName(screen(), t('kitchenDashboard.askTheChef'), 'button'));
  return screen();
}
const chef = (tree: ReactNode) => dialog(tree, t('kitchenDashboard.aiFamilyChef'));
const chefTextarea = (tree: ReactNode) => nodes(chef(tree)).filter((node) => node.type === 'textarea');
const chips = (tree: ReactNode) => buttons(chef(tree)).filter((node) => node.props['aria-label'] === undefined && String(node.props.className).includes('rounded-full'));
const sendButton = (tree: ReactNode) => byName(chef(tree), t('a11y.send'), 'button');
const asked = () => fetchMock.mock.calls.map(([url, init]) => ({ url, method: init.method, type: init.headers['Content-Type'], body: JSON.parse(init.body) as unknown }));

const CHIP_KEYS = ['kitchenDashboard.chefPrompt.quickDinners', 'kitchenDashboard.chefPrompt.usePantry', 'kitchenDashboard.chefPrompt.soccerTuesday', 'kitchenDashboard.chefPrompt.healthyLunches'];

describe('the smart kitchen', () => {
  describe('tonight and its shortcuts', () => {
    it('CONTROL-BA695CB782F8 the Ask the Chef button in the header opens the AI Family Chef dialog', async () => {
      const closed = screen();
      expect(dialogs(closed)).toHaveLength(0);
      const header = region(closed, 'header', t('kitchenDashboard.smartKitchen'));
      const ask = byName(header, t('kitchenDashboard.askTheChef'), 'button');
      expect(ask.props.disabled).toBe(false);

      await click(ask);

      expect(dialogTitles(screen())).toEqual([t('kitchenDashboard.aiFamilyChef')]);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('CONTROL-A8D3ECC80CEC the Plan with AI Chef button is offered only on a night with no dinner planned, and opens the chef', async () => {
      const planned = screen();
      expect(has(planned, 'Lemon chicken')).toBe(true);
      expect(buttons(planned).filter((node) => text(node).trim() === t('kitchenDashboard.planWithAiChef'))).toHaveLength(0);

      resetHookSlots(h.hooks);
      seed([], { tonight: null });
      const unplanned = screen();
      expect(has(unplanned, 'Lemon chicken')).toBe(false);
      const plan = byName(unplanned, t('kitchenDashboard.planWithAiChef'), 'button');
      expect(dialogs(unplanned)).toHaveLength(0);

      await click(plan);

      expect(dialogTitles(screen())).toEqual([t('kitchenDashboard.aiFamilyChef')]);
    });

    it('CONTROL-0A2283461B2A the Meal plan link goes to the meal planner', () => {
      const link = byName(screen(), t('kitchenDashboard.mealPlan'), 'a');
      expect(link.props.href).toBe('/dashboard/meals');
      expect(existsSync('app/(app)/dashboard/meals/page.tsx')).toBe(true);
    });

    it('CONTROL-237759632979 the Grocery link goes to the grocery list and carries the count of open items', () => {
      const none = nodes(screen()).filter((node) => node.type === 'a' && node.props.href === '/dashboard/grocery');
      expect(none).toHaveLength(1);
      expect(text(none[0]).trim()).toBe(t('kitchenDashboard.grocery'));

      seed([], { groceryOpen: 7 });
      const some = nodes(screen()).filter((node) => node.type === 'a' && node.props.href === '/dashboard/grocery');
      expect(some).toHaveLength(1);
      expect(text(some[0]).replace(/\s+/g, ' ').trim()).toBe(`${t('kitchenDashboard.grocery')} 7`);
      expect(existsSync('app/(app)/dashboard/grocery/page.tsx')).toBe(true);
    });

    it('CONTROL-2AF24E74971F the Fridge Chef link goes to the fridge chef', () => {
      const link = byName(screen(), t('kitchenDashboard.fridgeChef'), 'a');
      expect(link.props.href).toBe('/dashboard/fridge-chef');
      expect(existsSync('app/(app)/dashboard/fridge-chef/page.tsx')).toBe(true);
    });

    it('CONTROL-5DC3F83C7945 the Pantry link sits on the Use it up card, which dates each item against the family day', () => {
      const empty = region(screen(), 'section', t('kitchenDashboard.useItUp'));
      expect(has(empty, t('kitchenDashboard.nothingExpiringSoon'))).toBe(true);

      seed([], {
        expiring: [{ name: 'Spinach', expires_at: TODAY }, { name: 'Yoghurt', expires_at: '2026-10-11' }, { name: 'Cream', expires_at: '2026-10-08' }],
        upcoming: [{ date: '2026-10-12', mealType: 'dinner', dish: 'Tacos' }],
        leftoverNudge: 'Eat the chili today before it goes bad.',
      });
      const tree = screen();
      const card = region(tree, 'section', t('kitchenDashboard.useItUp'));
      const link = byName(card, t('kitchenDashboard.pantry'), 'a');
      expect(link.props.href).toBe('/dashboard/pantry');
      expect(existsSync('app/(app)/dashboard/pantry/page.tsx')).toBe(true);
      expect(has(card, t('kitchenDashboard.nothingExpiringSoon'))).toBe(false);
      const lines = nodes(card).filter((node) => node.type === 'div' && String(node.props.className).includes('justify-between rounded-xl')).map((node) => text(node));
      expect(lines).toEqual(['SpinachExpires today', 'YoghurtExpires tomorrow', 'CreamExpired 2d ago']);
      // The week strip and the nudge the same data feeds.
      expect(has(tree, 'Mon · dinner')).toBe(true);
      expect(has(tree, 'Tacos')).toBe(true);
      expect(has(tree, 'Eat the chili today before it goes bad.')).toBe(true);
    });
  });

  describe('the food score card', () => {
    const card = (tree: ReactNode) => nodes(tree).find((node) => node.type === 'div' && String(node.props.className).startsWith('rounded-3xl border border-border') && has(node, t('kitchenDashboard.foodHealth')))!;
    const save = (tree: ReactNode) => byName(card(tree), t('kitchenDashboard.saveTodayAposSScore'), 'button');

    it('CONTROL-DD3C501E4147 the Save today\'s score button files the score on screen, says so, and re-reads the page', async () => {
      const tree = screen();
      expect(has(card(tree), '72')).toBe(true);
      expect(has(card(tree), SCORE.headline)).toBe(true);
      expect(nodes(card(tree)).filter((node) => node.props.role === 'progressbar').map((node) => [node.props['aria-label'], node.props['aria-valuenow']]))
        .toEqual([['Meal Prep: 86 of 100', 86], ['Food Waste: 40 of 100', 40]]);
      expect(save(tree).props.disabled).toBe(false);

      await click(save(tree));

      expect(boundary.snapshotFoodScoreAction.mock.calls).toEqual([[{ overall: 72, grade: 'B', subScores: SCORE.subScores, coaching: SCORE.coaching }]]);
      expect(h.toasts).toEqual({ success: [t('kitchenDashboard.foodScoreSaved')], error: [] });
      expect(boundary.refresh).toHaveBeenCalledTimes(1);
      expect(save(screen()).props.disabled).toBe(false);
    });

    it('CONTROL-DD3C501E4147 the Save today\'s score button is disabled while the save is out, and a refused save is reported, not toasted as saved', async () => {
      const answer = deferred<Result>();
      boundary.snapshotFoodScoreAction.mockReturnValueOnce(answer.promise);
      const running = (save(screen()).props.onClick as () => Promise<void>)();
      expect(save(screen()).props.disabled).toBe(true);

      answer.resolve(refused);
      await running;

      expect(h.toasts).toEqual({ success: [], error: [refused.error] });
      expect(boundary.refresh).not.toHaveBeenCalled();
      expect(save(screen()).props.disabled).toBe(false);
    });

    it('CONTROL-DD3C501E4147 the Save today\'s score button is not offered for a score missing its nutrition part', () => {
      expect(has(screen(), t('kitchenDashboard.nutritionCouldNotBeLoaded'))).toBe(false);

      seed([], { nutritionUnavailable: true });
      const tree = screen();
      expect(has(card(tree), t('kitchenDashboard.nutritionCouldNotBeLoaded'))).toBe(true);
      expect(save(tree).props.disabled).toBe(true);
    });
  });

  describe('the leftovers card', () => {
    it('CONTROL-67EF0C861C12 the leftovers card lists what is fresh with its eat-by urgency, and says so when there is nothing, no table, or a failed read', () => {
      expect(has(leftoverSection(screen()), t('kitchenDashboard.noLeftoversLoggedLogOneAfter'))).toBe(true);

      seed([{ name: 'Chili', useBy: TODAY }, { name: 'Rice', useBy: '2026-10-14' }, { name: 'Soup', useBy: null }]);
      const listed = leftoverSection(screen());
      expect(rowTitles(listed)).toEqual(['Chili', 'Rice', 'Soup']);
      expect(rowSources(listed)).toEqual([]);
      expect(has(listed, 'Eat today')).toBe(true);
      expect(has(listed, 'Use by 4d — or freeze')).toBe(true);
      expect(has(listed, 'No date')).toBe(true);
      expect(has(listed, t('kitchenDashboard.noLeftoversLoggedLogOneAfter'))).toBe(false);
      expect(byTitle(listed, t('kitchenDashboard.markEaten'))).toHaveLength(3);

      seed([{ name: 'Chili' }], { leftoversUnavailable: true });
      const unavailable = leftoverSection(screen());
      expect(has(unavailable, t('kitchenDashboard.leftoversCouldNotBeLoaded'))).toBe(true);
      expect(has(unavailable, t('kitchenDashboard.noLeftoversLoggedLogOneAfter'))).toBe(false);

      seed([], { leftoversMissing: true });
      const missing = leftoverSection(screen());
      expect(has(missing, t('kitchenDashboard.leftoverTrackingTurnsOnOnceThe'))).toBe(true);
      expect(has(missing, t('kitchenDashboard.noLeftoversLoggedLogOneAfter'))).toBe(false);
    });

    it('CONTROL-67EF0C861C12 each leftover is listed under its own name, with the meal it came from beneath, so two from one dinner can be told apart', () => {
      seed([
        { name: 'Roast chicken', sourceMeal: 'Sunday dinner' },
        { name: 'Gravy', sourceMeal: 'Sunday dinner' },
        { name: 'Soup', sourceMeal: null },
        { name: 'Pizza', sourceMeal: 'Pizza' },
      ]);
      const listed = leftoverSection(screen());
      expect(rowTitles(listed)).toEqual(['Roast chicken', 'Gravy', 'Soup', 'Pizza']);
      expect(rowSources(listed)).toEqual(['Sunday dinner', 'Sunday dinner']);
    });

    it('CONTROL-1F58DA74A48F the Log button opens the Log a leftover dialog, and is disabled while leftover tracking is not installed', async () => {
      const tree = screen();
      const log = logButton(tree);
      expect(text(log).trim()).toBe('Log');
      expect(log.props.disabled).toBe(false);
      expect(dialogs(tree)).toHaveLength(0);

      await click(log);
      expect(dialogTitles(screen())).toEqual([t('kitchenDashboard.logALeftover')]);

      resetHookSlots(h.hooks);
      seed([], { leftoversMissing: true });
      expect(logButton(screen()).props.disabled).toBe(true);
    });

    it('CONTROL-DBE1834B48F4 the Mark eaten button marks that leftover eaten, takes it off the card, and reports a refused change', async () => {
      seed([{ name: 'Chili' }, { name: 'Rice' }]);
      const tree = screen();
      const eaten = byTitle(tree, t('kitchenDashboard.markEaten'));
      expect(eaten).toHaveLength(2);

      await click(eaten[1]);

      expect(boundary.updateLeftoverStatusAction.mock.calls).toEqual([[{ id: 'left-2', status: 'eaten' }]]);
      expect(store.map((row) => [row.name, row.status])).toEqual([['Chili', 'fresh'], ['Rice', 'eaten']]);
      expect(h.toasts.success).toHaveLength(1);
      expect(h.toasts.error).toEqual([]);
      expect(boundary.refresh).toHaveBeenCalledTimes(1);
      expect(rowTitles(screen())).toEqual(['Chili']);

      boundary.updateLeftoverStatusAction.mockResolvedValueOnce(refused);
      await click(byTitle(screen(), t('kitchenDashboard.markEaten'))[0]);
      expect(h.toasts.error).toEqual([refused.error]);
      expect(h.toasts.success).toHaveLength(1);
      expect(boundary.refresh).toHaveBeenCalledTimes(1);
      expect(rowTitles(screen())).toEqual(['Chili']);
    });

    it('CONTROL-DBE1834B48F4 the Mark eaten button and its two neighbours are disabled on that row only while the change is out', async () => {
      seed([{ name: 'Chili' }, { name: 'Rice' }]);
      const answer = deferred<Result>();
      boundary.updateLeftoverStatusAction.mockReturnValueOnce(answer.promise);
      const running = (byTitle(screen(), t('kitchenDashboard.markEaten'))[0].props.onClick as () => Promise<void>)();

      const during = screen();
      const titles = [t('kitchenDashboard.markEaten'), t('kitchenDashboard.freeze'), t('kitchenDashboard.remove')];
      expect(titles.map((title) => byTitle(during, title).map((node) => node.props.disabled))).toEqual([[true, false], [true, false], [true, false]]);

      answer.resolve({ ok: true });
      await running;
      expect(titles.map((title) => byTitle(screen(), title).map((node) => node.props.disabled))).toEqual([[false, false], [false, false], [false, false]]);
    });

    it('CONTROL-D3035C5F9AD4 the Freeze button marks that leftover frozen, takes it off the card, and reports a refused change', async () => {
      seed([{ name: 'Chili' }, { name: 'Rice' }]);
      const freeze = byTitle(screen(), t('kitchenDashboard.freeze'));
      expect(freeze).toHaveLength(2);

      await click(freeze[0]);

      expect(boundary.updateLeftoverStatusAction.mock.calls).toEqual([[{ id: 'left-1', status: 'frozen' }]]);
      expect(store.map((row) => [row.name, row.status])).toEqual([['Chili', 'frozen'], ['Rice', 'fresh']]);
      expect(h.toasts.success).toHaveLength(1);
      expect(boundary.refresh).toHaveBeenCalledTimes(1);
      expect(rowTitles(screen())).toEqual(['Rice']);

      boundary.updateLeftoverStatusAction.mockResolvedValueOnce(refused);
      await click(byTitle(screen(), t('kitchenDashboard.freeze'))[0]);
      expect(h.toasts.error).toEqual([refused.error]);
      expect(h.toasts.success).toHaveLength(1);
      expect(rowTitles(screen())).toEqual(['Rice']);
    });

    it('CONTROL-AA9300F0B63F the Remove button deletes that leftover, takes it off the card, and reports a refused delete', async () => {
      seed([{ name: 'Chili' }, { name: 'Rice' }]);
      const remove = byTitle(screen(), t('kitchenDashboard.remove'));
      expect(remove).toHaveLength(2);

      await click(remove[1]);

      expect(boundary.confirms).toEqual([{ title: t('confirm.removeNamed', { name: 'Rice' }), body: t('confirm.cannotBeUndone') }]);
      expect(boundary.deleteLeftoverAction.mock.calls).toEqual([[{ id: 'left-2' }]]);
      expect(store.map((row) => row.name)).toEqual(['Chili']);
      expect(h.toasts.error).toEqual([]);
      expect(boundary.refresh).toHaveBeenCalledTimes(1);
      expect(rowTitles(screen())).toEqual(['Chili']);

      boundary.deleteLeftoverAction.mockResolvedValueOnce(refused);
      await click(byTitle(screen(), t('kitchenDashboard.remove'))[0]);
      expect(h.toasts.error).toEqual([refused.error]);
      expect(boundary.refresh).toHaveBeenCalledTimes(1);
      expect(rowTitles(screen())).toEqual(['Chili']);
    });

    it('CONTROL-AA9300F0B63F the Remove button asks before it deletes, naming the leftover, and a No leaves it on the card', async () => {
      seed([{ name: 'Chili' }, { name: 'Rice', sourceMeal: 'Friday curry' }]);
      h.confirmAnswer = false;

      await click(byTitle(screen(), t('kitchenDashboard.remove'))[1]);

      expect(boundary.confirms).toEqual([{ title: 'Remove “Rice”?', body: t('confirm.cannotBeUndone') }]);
      expect(boundary.deleteLeftoverAction).not.toHaveBeenCalled();
      expect(store.map((row) => row.name)).toEqual(['Chili', 'Rice']);
      expect(h.toasts).toEqual({ success: [], error: [] });
      expect(boundary.refresh).not.toHaveBeenCalled();
      const after = screen();
      expect(rowTitles(after)).toEqual(['Chili', 'Rice']);
      expect(byTitle(after, t('kitchenDashboard.remove')).map((node) => node.props.disabled)).toEqual([false, false]);
    });
  });

  describe('the Log a leftover dialog', () => {
    const title = () => t('kitchenDashboard.logALeftover');

    it('CONTROL-F76FC82DB25B the Log a leftover dialog is on screen only after Log is pressed', async () => {
      expect(dialogs(screen())).toHaveLength(0);
      const open = await openLeftoverDialog();
      expect(dialogTitles(open)).toEqual([title()]);
      expect(nodes(dialog(open, title())).filter((node) => node.type === 'form')).toHaveLength(1);
    });

    it('CONTROL-97CEB015E872 the dialog\'s own close dismisses it without saving', async () => {
      const open = await openLeftoverDialog();

      (dialog(open, title()).props.onClose as () => void)();

      expect(dialogs(screen())).toHaveLength(0);
      expect(boundary.addLeftoverAction).not.toHaveBeenCalled();
      expect(boundary.refresh).not.toHaveBeenCalled();
    });

    it('CONTROL-C5BB0E6F3842 submitting the form saves the leftover with every field, says so, closes the dialog and shows it on the card', async () => {
      const open = await openLeftoverDialog();
      const names = ['whatIsIt', 'fromWhichMeal', 'howMuch', 'eatBy', 'where'].map((key) => field(open, t(`kitchenDashboard.${key}`)).props.name);
      expect(names).toEqual(['name', 'source', 'qty', 'useBy', 'location']);

      await submit(form(dialog(open, title())), { name: '  Pulled pork  ', source: ' ', qty: ' 3 bowls ', useBy: '2026-10-11', location: 'counter' });

      expect(boundary.addLeftoverAction.mock.calls).toEqual([[{ name: 'Pulled pork', sourceMeal: null, quantity: '3 bowls', useBy: '2026-10-11', location: 'counter' }]]);
      expect(h.toasts).toEqual({ success: [t('kitchenDashboard.leftoverLogged')], error: [] });
      expect(boundary.refresh).toHaveBeenCalledTimes(1);
      const after = screen();
      expect(dialogs(after)).toHaveLength(0);
      expect(rowTitles(after)).toEqual(['Pulled pork']);
      expect(has(leftoverSection(after), 'Eat tomorrow')).toBe(true);
    });

    it('CONTROL-C5BB0E6F3842 a refused save is reported and leaves the dialog open, and a blank name is asked for before anything is sent', async () => {
      const open = await openLeftoverDialog();

      await submit(form(dialog(open, title())), { name: '   ', location: 'fridge' });
      expect(boundary.addLeftoverAction).not.toHaveBeenCalled();
      expect(h.toasts.error).toEqual([t('kitchenDashboard.giveTheLeftoverAName')]);
      expect(dialogTitles(screen())).toEqual([title()]);

      boundary.addLeftoverAction.mockResolvedValueOnce(refused);
      await submit(form(dialog(screen(), title())), { name: 'Chili', location: 'fridge' });
      expect(boundary.addLeftoverAction).toHaveBeenCalledTimes(1);
      expect(h.toasts).toEqual({ success: [], error: [t('kitchenDashboard.giveTheLeftoverAName'), refused.error] });
      expect(boundary.refresh).not.toHaveBeenCalled();
      const after = screen();
      expect(dialogTitles(after)).toEqual([title()]);
      expect(has(leftoverSection(after), t('kitchenDashboard.noLeftoversLoggedLogOneAfter'))).toBe(true);
    });

    it('CONTROL-50AA461AF759 the What is it? field is the required name the leftover is saved and listed under', async () => {
      const open = await openLeftoverDialog();
      const name = field(open, t('kitchenDashboard.whatIsIt'));
      expect(name.type).toBe('input');
      expect(name.props.name).toBe('name');
      expect(name.props.placeholder).toBe(t('kitchenDashboard.roastChicken'));
      const location = field(open, t('kitchenDashboard.where'));

      await submit(form(dialog(open, title())), { [name.props.name as string]: 'Dal makhani', [location.props.name as string]: String(optionValues(location)[0]) });

      expect(boundary.addLeftoverAction.mock.calls).toEqual([[{ name: 'Dal makhani', sourceMeal: null, quantity: null, useBy: null, location: 'fridge' }]]);
      expect(rowTitles(screen())).toEqual(['Dal makhani']);
    });

    it('CONTROL-1FFD5A5D1017 the From which meal? field is saved as the leftover\'s source meal', async () => {
      const open = await openLeftoverDialog();
      const source = field(open, t('kitchenDashboard.fromWhichMeal'));
      expect(source.type).toBe('input');
      expect(source.props.name).toBe('source');
      expect(source.props.placeholder).toBe(t('kitchenDashboard.sundayDinner'));

      await submit(form(dialog(open, title())), { name: 'Gravy', [source.props.name as string]: '  Thursday roast ' });

      expect(boundary.addLeftoverAction.mock.calls[0][0]).toMatchObject({ name: 'Gravy', sourceMeal: 'Thursday roast' });
      expect(store).toEqual([expect.objectContaining({ name: 'Gravy', sourceMeal: 'Thursday roast' })]);
      expect(rowTitles(screen())).toEqual(['Gravy']);
      expect(rowSources(screen())).toEqual(['Thursday roast']);
    });

    it('CONTROL-475AD56F01A3 the How much? field is saved as the leftover\'s quantity', async () => {
      const open = await openLeftoverDialog();
      const qty = field(open, t('kitchenDashboard.howMuch'));
      expect(qty.type).toBe('input');
      expect(qty.props.name).toBe('qty');
      expect(qty.props.placeholder).toBe(t('kitchenDashboard.2Servings'));

      await submit(form(dialog(open, title())), { name: 'Gravy', [qty.props.name as string]: ' half a jug ' });

      expect(boundary.addLeftoverAction.mock.calls[0][0]).toMatchObject({ name: 'Gravy', quantity: 'half a jug' });
      expect(store).toEqual([expect.objectContaining({ name: 'Gravy', quantity: 'half a jug' })]);
    });

    it('CONTROL-BA57FF9FCE8C the Eat by date is saved as the use-by day and sets the urgency the card shows', async () => {
      const open = await openLeftoverDialog();
      const useBy = field(open, t('kitchenDashboard.eatBy'));
      expect(useBy.type).toBe('input');
      expect(useBy.props.name).toBe('useBy');
      expect(useBy.props.type).toBe('date');

      await submit(form(dialog(open, title())), { name: 'Gravy', [useBy.props.name as string]: '2026-10-12' });

      expect(boundary.addLeftoverAction.mock.calls[0][0]).toMatchObject({ name: 'Gravy', useBy: '2026-10-12' });
      const card = leftoverSection(screen());
      expect(has(card, 'Eat within 2d')).toBe(true);
      expect(has(card, 'No date')).toBe(false);
    });

    it('CONTROL-F9706C206C6B the Where select offers fridge, freezer, counter and other, and the one picked is saved', async () => {
      const open = await openLeftoverDialog();
      const location = field(open, t('kitchenDashboard.where'));
      expect(location.type).toBe('select');
      expect(location.props.name).toBe('location');
      expect(optionValues(location)).toEqual(['fridge', 'freezer', 'counter', 'other']);
      expect(nodes(location.props.children as ReactNode).filter((node) => node.type === 'option').map((node) => text(node)))
        .toEqual(['fridge', 'freezer', 'counter', 'other'].map((key) => t(`kitchenDashboard.${key}`)));

      await submit(form(dialog(open, title())), { name: 'Stock', [location.props.name as string]: String(optionValues(location)[1]) });

      expect(boundary.addLeftoverAction.mock.calls[0][0]).toMatchObject({ name: 'Stock', location: 'freezer' });
      expect(store).toEqual([expect.objectContaining({ name: 'Stock', location: 'freezer' })]);
    });

    it('CONTROL-2A4BE8622E6F the Cancel button closes the dialog without submitting or saving', async () => {
      const open = await openLeftoverDialog();
      const cancel = byName(dialog(open, title()), t('kitchenDashboard.cancel'), 'button');
      expect(cancel.props.type).toBe('button');

      await click(cancel);

      expect(dialogs(screen())).toHaveLength(0);
      expect(boundary.addLeftoverAction).not.toHaveBeenCalled();
      expect(h.toasts).toEqual({ success: [], error: [] });
    });

    it('CONTROL-263FCEA73EAA the Log leftover button is the form\'s submit, and is disabled while the save is out', async () => {
      const open = await openLeftoverDialog();
      const openForm = form(dialog(open, title()));
      const submits = buttons(openForm).filter((node) => node.props.type === 'submit');
      expect(submits).toHaveLength(1);
      expect(submits[0]).toBe(byName(open, t('kitchenDashboard.logLeftover'), 'button'));
      expect(submits[0].props.disabled).toBe(false);
      expect(submits[0].props.onClick).toBeUndefined();

      const answer = deferred<Result>();
      boundary.addLeftoverAction.mockReturnValueOnce(answer.promise);
      const running = submit(openForm, { name: 'Chili', location: 'fridge' });
      await settle();
      const during = byName(screen(), t('kitchenDashboard.logLeftover'), 'button');
      expect(during.props.disabled).toBe(true);
      expect(during.props['data-loading']).toBe(true);
      expect(dialogTitles(screen())).toEqual([title()]);

      answer.resolve(refused);
      await running;
      expect(byName(screen(), t('kitchenDashboard.logLeftover'), 'button').props.disabled).toBe(false);
      expect(h.toasts.error).toEqual([refused.error]);
    });
  });

  describe('the AI Family Chef dialog', () => {
    it('CONTROL-95501386A166 the chef dialog opens empty: four suggestions, a blank request and no plan', async () => {
      const open = await openChef();
      expect(dialogTitles(open)).toEqual([t('kitchenDashboard.aiFamilyChef')]);
      expect(chips(open)).toHaveLength(4);
      expect(chefTextarea(open)).toHaveLength(1);
      expect(chefTextarea(open)[0].props.value).toBe('');
      expect(nodes(chef(open)).filter((node) => node.type === 'a')).toHaveLength(0);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('CONTROL-1BD2DF3C9808 the chef dialog\'s own close dismisses it', async () => {
      const open = await openChef();

      (chef(open).props.onClose as () => void)();

      expect(dialogs(screen())).toHaveLength(0);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('CONTROL-6E463FC45A21 each suggestion chip sends its own sentence to the chef and shows the plan that comes back', async () => {
      const open = await openChef();
      const sentences = CHIP_KEYS.map((key) => t(key));
      expect(chips(open).map((node) => text(node))).toEqual(sentences);
      expect(new Set(sentences).size).toBe(4);
      expect(chips(open).map((node) => [node.props.type, node.props.disabled])).toEqual([['button', false], ['button', false], ['button', false], ['button', false]]);

      await click(chips(open)[2]);

      expect(asked()).toEqual([{ url: '/api/ai/chef', method: 'POST', type: 'application/json', body: { request: sentences[2] } }]);
      const answered = screen();
      expect(has(chef(answered), REPLY.message)).toBe(true);
      expect(chefTextarea(answered)[0].props.value).toBe(sentences[2]);
      // The suggestions give way to the plan.
      expect(chips(answered)).toHaveLength(0);

      // And the other three each send theirs.
      await click(chips(open)[0]);
      await click(chips(open)[1]);
      await click(chips(open)[3]);
      expect(asked().map((call) => call.body)).toEqual([sentences[2], sentences[0], sentences[1], sentences[3]].map((request) => ({ request })));
    });

    it('CONTROL-6E463FC45A21 the suggestion chips are disabled while the chef is answering', async () => {
      const open = await openChef();
      const answer = deferred<ChefResponse>();
      fetchMock.mockReturnValueOnce(answer.promise);
      const running = (chips(open)[0].props.onClick as () => Promise<void>)();

      const during = screen();
      expect(chips(during).map((node) => node.props.disabled)).toEqual([true, true, true, true]);
      expect(sendButton(during).props.disabled).toBe(true);

      answer.resolve({ ok: true, json: async () => ({ reply: REPLY, source: 'ai' }) });
      await running;
      expect(sendButton(screen()).props.disabled).toBe(false);
    });

    it('CONTROL-DC0E52536A66 the request box holds what is typed, and Cmd+Enter or Ctrl+Enter sends it while a plain Enter does not', async () => {
      const open = await openChef();
      const box = chefTextarea(open)[0];
      expect(box.props.placeholder).toBe(t('kitchenDashboard.askTheChefAnythingEG'));

      change(box, 'Dinner with the leftover rice');
      const typed = chefTextarea(screen())[0];
      expect(typed.props.value).toBe('Dinner with the leftover rice');

      const keyDown = typed.props.onKeyDown as (event: { key: string; metaKey: boolean; ctrlKey: boolean }) => void;
      keyDown({ key: 'Enter', metaKey: false, ctrlKey: false });
      keyDown({ key: 'a', metaKey: true, ctrlKey: false });
      await settle();
      expect(fetchMock).not.toHaveBeenCalled();

      keyDown({ key: 'Enter', metaKey: true, ctrlKey: false });
      await settle();
      expect(asked().map((call) => call.body)).toEqual([{ request: 'Dinner with the leftover rice' }]);
      expect(has(chef(screen()), REPLY.message)).toBe(true);

      change(chefTextarea(screen())[0], 'Something with eggs');
      (chefTextarea(screen())[0].props.onKeyDown as typeof keyDown)({ key: 'Enter', metaKey: false, ctrlKey: true });
      await settle();
      expect(asked().map((call) => call.body)).toEqual([{ request: 'Dinner with the leftover rice' }, { request: 'Something with eggs' }]);
    });

    it('CONTROL-DC0E52536A66 Cmd+Enter while the chef is still answering does not send the request a second time', async () => {
      const open = await openChef();
      change(chefTextarea(open)[0], 'Dinners');
      const answer = deferred<ChefResponse>();
      fetchMock.mockReturnValueOnce(answer.promise);
      const first = (sendButton(screen()).props.onClick as () => Promise<void>)();
      expect(fetchMock).toHaveBeenCalledTimes(1);

      const during = chefTextarea(screen())[0];
      expect(sendButton(screen()).props.disabled).toBe(true);
      (during.props.onKeyDown as (event: { key: string; metaKey: boolean; ctrlKey: boolean }) => void)({ key: 'Enter', metaKey: true, ctrlKey: false });
      await settle();
      expect(fetchMock).toHaveBeenCalledTimes(1);

      answer.resolve({ ok: true, json: async () => ({ reply: REPLY, source: 'ai' }) });
      await first;
      expect(has(chef(screen()), REPLY.message)).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('CONTROL-1576898DB6A4 the Send button posts the typed request, trimmed, and shows the whole plan: meals, costs, tags, groceries and tips', async () => {
      const open = await openChef();
      const send = sendButton(open);
      expect(send.props['aria-label']).toBe('Send');

      // Nothing typed: nothing is sent.
      await click(send);
      change(chefTextarea(open)[0], '   ');
      await click(sendButton(screen()));
      expect(fetchMock).not.toHaveBeenCalled();

      change(chefTextarea(screen())[0], '  Quick dinners for a busy week  ');
      await click(sendButton(screen()));

      expect(asked()).toEqual([{ url: '/api/ai/chef', method: 'POST', type: 'application/json', body: { request: 'Quick dinners for a busy week' } }]);
      const plan = chef(screen());
      expect(has(plan, REPLY.message)).toBe(true);
      expect(has(plan, 'Sheet-pan gnocchi')).toBe(true);
      expect(has(plan, 'Soccer night, on the table in 20 minutes')).toBe(true);
      expect(has(plan, 'Spinach frittata')).toBe(true);
      expect(nodes(plan).filter((node) => node.type === 'span' && text(node) === '$12.50')).toHaveLength(1);
      expect(nodes(plan).filter((node) => node.type === 'span' && text(node) === t('kitchenDashboard.quick'))).toHaveLength(1);
      expect(nodes(plan).filter((node) => node.type === 'span' && text(node) === t('kitchenDashboard.usesUp'))).toHaveLength(1);
      expect(has(plan, t('kitchenDashboard.addToGrocery'))).toBe(true);
      expect(has(plan, 'Gnocchi')).toBe(true);
      expect(has(plan, 'Eggs')).toBe(true);
      expect(has(plan, 'Roast the squash on Sunday.')).toBe(true);
      // A real AI answer carries neither "not configured" nor "unavailable".
      expect(has(plan, t('kitchenDashboard.aiIsntConfiguredShowingAPlan'))).toBe(false);
      expect(has(plan, t('kitchenDashboard.aiChefUnavailableShowingAPlan'))).toBe(false);
      expect(h.toasts).toEqual({ success: [], error: [] });
    });

    it('CONTROL-1576898DB6A4 the Send button says which kind of plan came back when the AI is not configured or did not answer', async () => {
      const open = await openChef();
      change(chefTextarea(open)[0], 'Dinners');
      fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ reply: REPLY, source: 'fallback' }) });
      await click(sendButton(screen()));
      expect(has(chef(screen()), t('kitchenDashboard.aiIsntConfiguredShowingAPlan'))).toBe(true);
      expect(has(chef(screen()), t('kitchenDashboard.aiChefUnavailableShowingAPlan'))).toBe(false);

      fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ reply: REPLY, source: 'unavailable' }) });
      await click(sendButton(screen()));
      expect(has(chef(screen()), t('kitchenDashboard.aiChefUnavailableShowingAPlan'))).toBe(true);
      expect(has(chef(screen()), t('kitchenDashboard.aiIsntConfiguredShowingAPlan'))).toBe(false);
    });

    it('CONTROL-1576898DB6A4 the Send button reports the server\'s refusal or a dropped connection, shows no plan, and can be pressed again', async () => {
      const open = await openChef();
      change(chefTextarea(open)[0], 'Dinners');
      fetchMock.mockResolvedValueOnce({ ok: false, json: async () => ({ error: 'Too many chef requests. Please wait.' }) });
      await click(sendButton(screen()));
      expect(h.toasts.error).toEqual(['Too many chef requests. Please wait.']);
      expect(has(chef(screen()), REPLY.message)).toBe(false);
      expect(chips(screen())).toHaveLength(4);
      expect(sendButton(screen()).props.disabled).toBe(false);

      fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'));
      await click(sendButton(screen()));
      expect(h.toasts.error).toEqual(['Too many chef requests. Please wait.', t('kitchenDashboard.networkProblemPleaseTryAgain')]);
      expect(has(chef(screen()), REPLY.message)).toBe(false);
      expect(sendButton(screen()).props.disabled).toBe(false);
      expect(chefTextarea(screen())[0].props.value).toBe('Dinners');
    });

    it('CONTROL-C53C2364F928 the Ask again button clears the plan and its notice and brings the suggestions back', async () => {
      const open = await openChef();
      change(chefTextarea(open)[0], 'Dinners');
      fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ reply: REPLY, source: 'fallback' }) });
      await click(sendButton(screen()));
      const answered = screen();
      expect(chips(answered)).toHaveLength(0);
      const again = byName(chef(answered), t('kitchenDashboard.askAgain'), 'button');

      await click(again);

      const cleared = screen();
      expect(dialogTitles(cleared)).toEqual([t('kitchenDashboard.aiFamilyChef')]);
      expect(has(chef(cleared), REPLY.message)).toBe(false);
      expect(has(chef(cleared), 'Sheet-pan gnocchi')).toBe(false);
      expect(has(chef(cleared), t('kitchenDashboard.aiIsntConfiguredShowingAPlan'))).toBe(false);
      expect(chips(cleared)).toHaveLength(4);
      expect(buttons(chef(cleared)).filter((node) => text(node).trim() === t('kitchenDashboard.askAgain'))).toHaveLength(0);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('CONTROL-0E1B00E6EFFD the Open meal plan link appears with a plan, goes to the meal planner and closes the chef', async () => {
      const open = await openChef();
      change(chefTextarea(open)[0], 'Dinners');
      await click(sendButton(screen()));
      const answered = chef(screen());
      const links = nodes(answered).filter((node) => node.type === 'a');
      expect(links).toHaveLength(1);
      expect(links[0]).toBe(byName(answered, t('kitchenDashboard.openMealPlan'), 'a'));
      expect(links[0].props.href).toBe('/dashboard/meals');

      await click(links[0]);

      expect(dialogs(screen())).toHaveLength(0);
    });
  });
});
