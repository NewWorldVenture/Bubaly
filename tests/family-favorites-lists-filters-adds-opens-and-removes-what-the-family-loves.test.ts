// components/meals/favorites-view.tsx — Family Favorites. The family keeps the
// recipes, restaurants, meals, snacks and drinks it loves (family_favorites):
// a grid of cards, filter chips by kind, an "Add favorite" dialog, a link out
// on a card that has one, and a remove button on each card. Every control is
// driven here the way a user would: click, type, pick, submit; and the outcome
// is read back from the database, the screen and the toasts.
//
// The REAL FavoritesView, rendered with tests/helpers/module-harness.tsx
// against an InMemorySupabase. Only module boundaries are replaced: the
// realtime hook, the Supabase client, app context, toast, confirm, the locale
// provider and the UI primitives (plain host elements).
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { describeDbError } from '@/lib/supabase/errors';
import { createInMemorySupabase, withFaults, type FaultCall } from './helpers/in-memory-supabase';
import { FAMILY, HOUSEHOLD_DEFAULTS } from './helpers/household-fixtures';
import { allByName, byName, change, click, form, has, nodes, render, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
/** Every question put to the person before a delete, in the app's own dialog. */
const asked = vi.hoisted(() => [] as { title: string; body?: string }[]);

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).realtimeQueryModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
// The app's own dialog: records what it was asked and answers `h.confirmAnswer`.
vi.mock('@/components/ui/confirm', () => ({
  useConfirm: () => async (request: { title: string; body?: string }) => { asked.push(request); return h.confirmAnswer; },
}));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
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

const { FavoritesView } = await import('@/components/meals/favorites-view');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const fail = { code: 'XX000', message: 'database unavailable' };
const failed = describeDbError(fail);

let db: ReturnType<typeof createInMemorySupabase>;
let faultOn: ((table: string, calls: FaultCall[]) => typeof fail | null) | null;

const LASAGNA = { id: 'fav-1', name: 'Grandma’s lasagna', kind: 'recipe', rating: 4, notes: 'Sunday dinner', ref_url: 'https://recipes.example/lasagna', created_at: '2026-10-03T00:00:00Z' };
const LUIGIS = { id: 'fav-2', name: 'Luigi’s', kind: 'restaurant', rating: null, notes: null, ref_url: null, created_at: '2026-10-02T00:00:00Z' };
const POPCORN = { id: 'fav-3', name: 'Movie popcorn', kind: 'snack', rating: 2, notes: null, ref_url: null, created_at: '2026-10-01T00:00:00Z' };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-10T15:00:00Z'));
  resetHookSlots(h.hooks);
  db = createInMemorySupabase({ defaults: HOUSEHOLD_DEFAULTS });
  faultOn = null;
  h.db = withFaults(db, (table, calls) => faultOn?.(table, calls) ?? null);
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.toasts = { success: [], error: [] }; h.timeZone = 'UTC';
  asked.length = 0;
  answer(true);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

/** What the person answers when asked before a delete. */
function answer(yes: boolean) {
  h.confirmAnswer = yes;
  // The browser's own dialog is not how this screen asks.
  vi.stubGlobal('confirm', () => { throw new Error('asked in the browser’s native dialog'); });
}

const screen = () => render(h.hooks, createElement(FavoritesView));
const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const cls = (node: Node) => (typeof node.props.className === 'string' ? node.props.className : '');
/** The favorites on screen, by name, in the order they are shown. */
const shown = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'p' && cls(node).includes('truncate')).map((node) => text(node));
/** The card a favorite is drawn in. */
function card(tree: ReactNode, name: string): Node {
  const found = nodes(tree).find((node) => node.type === 'div' && cls(node).includes('group') && shown(node).includes(name));
  if (!found) throw new Error(`no card for ${name}`);
  return found;
}
const filledStars = (tree: ReactNode) => nodes(tree).filter((node) => cls(node).includes('fill-amber-400')).length;
const writes = () => h.calls.filter((call) => call.table === 'family_favorites' && call.calls.some((c) => c === 'insert' || c === 'update' || c === 'delete'));

/** The control a Field wraps, found by the label the user reads. */
function field(tree: ReactNode, label: string): Node {
  const wrapper = nodes(tree).find((node) => node.type === 'label' && Array.isArray(node.props.children) && node.props.children[0] === label);
  if (!wrapper) throw new Error(`no field labelled ${label}`);
  const control = nodes(wrapper.props.children as ReactNode).find((node) => node.type === 'input' || node.type === 'select' || node.type === 'textarea');
  if (!control) throw new Error(`field ${label} holds no control`);
  return control;
}
const optionValues = (select: Node) => nodes(select.props.children as ReactNode).filter((node) => node.type === 'option').map((node) => String(node.props.value));
const submitButton = (tree: ReactNode) => nodes(form(tree)).filter((node) => node.type === 'button' && node.props.type === 'submit');

/** Open the Add favorite dialog from the header and return the screen with it open. */
async function openAdd(): Promise<ReactNode> {
  await click(byName(screen(), t('favorites.addFavorite'), 'button'));
  return screen();
}

describe('family favorites', () => {
  describe('the list', () => {
    it('CONTROL-F0F0B870B656 a failed read shows the error instead of an empty list, and Try again re-reads the favorites', async () => {
      db.seed('family_favorites', [LASAGNA]);
      h.readErrors = { family_favorites: 'network down' };
      const broken = screen();
      expect(nodes(broken).filter((node) => node.props.role === 'alert')).toHaveLength(1);
      expect(has(broken, t('favoritesView.couldNotLoadFavoritesRefresh'))).toBe(true);
      expect(has(broken, t('favorites.noFavoritesYet'))).toBe(false);
      expect(shown(broken)).toEqual([]);

      await click(byName(broken, 'Try again', 'button'));

      expect(h.refreshes).toEqual(['family_favorites']);
      const healed = screen();
      expect(nodes(healed).filter((node) => node.props.role === 'alert')).toHaveLength(0);
      expect(shown(healed)).toEqual(['Grandma’s lasagna']);
    });

    it('a card shows the favorite’s name, kind, rating and notes, newest first after a re-read', async () => {
      db.seed('family_favorites', [POPCORN, LASAGNA, LUIGIS]);
      // Another family's favorite is never this family's to see.
      db.seed('family_favorites', [{ id: 'fav-x', family_id: '0f0f0f0f-0000-4000-8000-000000000099', name: 'Someone else’s', kind: 'meal' }]);
      h.readErrors = { family_favorites: 'network down' };
      await click(byName(screen(), 'Try again', 'button'));
      const tree = screen();

      expect(shown(tree)).toEqual(['Grandma’s lasagna', 'Luigi’s', 'Movie popcorn']);
      const lasagna = card(tree, 'Grandma’s lasagna');
      expect(has(lasagna, 'Recipe')).toBe(true);
      expect(has(lasagna, 'Sunday dinner')).toBe(true);
      expect(filledStars(lasagna)).toBe(4);
      expect(filledStars(card(tree, 'Movie popcorn'))).toBe(2);
      // No rating, no stars at all.
      expect(filledStars(card(tree, 'Luigi’s'))).toBe(0);
      expect(nodes(card(tree, 'Luigi’s')).filter((node) => cls(node).includes('h-3.5 w-3.5'))).toHaveLength(0);
    });

    it('CONTROL-CE966423DE47 with no favorites yet the empty state says so and its Add favorite button opens the dialog', async () => {
      const empty = screen();
      expect(has(empty, t('favorites.noFavoritesYet'))).toBe(true);
      expect(has(empty, t('favoritesView.saveTheRecipesRestaurantsAnd'))).toBe(true);
      // Two buttons carry the name: the header's and the empty state's.
      const buttons = allByName(empty, t('favorites.addFavorite'), 'button');
      expect(buttons).toHaveLength(2);
      expect(dialogs(empty)).toHaveLength(0);

      await click(buttons[1]);

      expect(dialogs(screen()).map((node) => node.props['aria-label'])).toEqual([t('favorites.addFavorite')]);
    });

    it('CONTROL-B309BF7F6244 the header’s Add favorite button opens the dialog over a list that already has favorites', async () => {
      db.seed('family_favorites', [LASAGNA]);
      const tree = screen();
      const buttons = allByName(tree, t('favorites.addFavorite'), 'button');
      // Only the header's: the empty state is not shown.
      expect(buttons).toHaveLength(1);
      expect(has(tree, t('favorites.noFavoritesYet'))).toBe(false);

      await click(buttons[0]);

      expect(dialogs(screen()).map((node) => node.props['aria-label'])).toEqual([t('favorites.addFavorite')]);
    });
  });

  describe('the filter chips', () => {
    const chip = (tree: ReactNode, name: string) => byName(tree, name, 'button');
    const isActive = (node: Node) => cls(node).includes('bg-brand/15');

    it('CONTROL-80927D316688 a kind chip, one per kind in use with its count, narrows the grid to that kind', async () => {
      db.seed('family_favorites', [LASAGNA, LUIGIS, POPCORN, { id: 'fav-4', name: 'Pesto', kind: 'recipe', created_at: '2026-09-30T00:00:00Z' }]);
      const all = screen();
      expect(shown(all)).toHaveLength(4);
      // Kinds nobody has saved get no chip.
      expect(allByName(all, /\(\d+\)$/, 'button').map((node) => text(node).trim()))
        .toEqual(['All (4)', '📖 Recipe (2)', '🍴 Restaurant (1)', '🍿 Snack (1)']);
      expect(isActive(chip(all, '📖 Recipe (2)'))).toBe(false);

      await click(chip(all, '📖 Recipe (2)'));
      const recipes = screen();
      expect(shown(recipes)).toEqual(['Grandma’s lasagna', 'Pesto']);
      expect(isActive(chip(recipes, '📖 Recipe (2)'))).toBe(true);
      expect(isActive(chip(recipes, 'All (4)'))).toBe(false);

      await click(chip(recipes, '🍿 Snack (1)'));
      const snacks = screen();
      expect(shown(snacks)).toEqual(['Movie popcorn']);
      expect(isActive(chip(snacks, '🍿 Snack (1)'))).toBe(true);
      expect(isActive(chip(snacks, '📖 Recipe (2)'))).toBe(false);
    });

    it('CONTROL-9BDFD9D90F4C the All chip counts every favorite, starts active, and brings the whole grid back', async () => {
      db.seed('family_favorites', [LASAGNA, LUIGIS, POPCORN]);
      const first = screen();
      expect(isActive(chip(first, 'All (3)'))).toBe(true);
      await click(chip(first, '🍴 Restaurant (1)'));
      const narrowed = screen();
      expect(shown(narrowed)).toEqual(['Luigi’s']);
      expect(isActive(chip(narrowed, 'All (3)'))).toBe(false);

      await click(chip(narrowed, 'All (3)'));

      const back = screen();
      expect(shown(back)).toEqual(['Grandma’s lasagna', 'Luigi’s', 'Movie popcorn']);
      expect(isActive(chip(back, 'All (3)'))).toBe(true);
      expect(isActive(chip(back, '🍴 Restaurant (1)'))).toBe(false);
    });

    it('CONTROL-9CE6607F6C2E every chip is a button named by its label and count, and a click changes which one is marked active', async () => {
      db.seed('family_favorites', [LASAGNA, POPCORN]);
      const tree = screen();
      const chips = allByName(tree, /\(\d+\)$/);
      expect(chips.map((node) => node.type)).toEqual(['button', 'button', 'button']);
      expect(chips.map((node) => text(node).trim())).toEqual(['All (2)', '📖 Recipe (1)', '🍿 Snack (1)']);
      expect(chips.map(isActive)).toEqual([true, false, false]);

      await click(chips[2]);

      expect(allByName(screen(), /\(\d+\)$/).map(isActive)).toEqual([false, false, true]);
    });
  });

  describe('a card', () => {
    it('removing the last favorite of the kind being filtered brings the rest of the grid back, with All selected', async () => {
      db.seed('family_favorites', [LASAGNA, LUIGIS, POPCORN]);
      await click(byName(screen(), '🍿 Snack (1)', 'button'));
      expect(shown(screen())).toEqual(['Movie popcorn']);

      await click(byName(card(screen(), 'Movie popcorn'), t('favoritesView.remove'), 'button'));

      expect(db.table('family_favorites').map((row) => row.id)).toEqual(['fav-1', 'fav-2']);
      const tree = screen();
      // The Snack chip is gone with its last favorite; the screen is not left blank.
      expect(allByName(tree, /\(\d+\)$/, 'button').map((node) => text(node).trim())).toEqual(['All (2)', '📖 Recipe (1)', '🍴 Restaurant (1)']);
      expect(shown(tree)).toEqual(['Grandma’s lasagna', 'Luigi’s']);
      expect(cls(byName(tree, 'All (2)', 'button'))).toContain('bg-brand/15');
    });

    it('a stored link that is not a web address is shown as plain text, never as an Open link that goes nowhere', () => {
      db.seed('family_favorites', [
        { ...LASAGNA, ref_url: 'ask grandma for the card' },
        { ...LUIGIS, ref_url: 'javascript:alert(1)' },
      ]);
      const tree = screen();

      expect(nodes(tree).filter((node) => node.type === 'a')).toHaveLength(0);
      expect(has(tree, t('favoritesView.open'))).toBe(false);
      expect(has(card(tree, 'Grandma’s lasagna'), 'ask grandma for the card')).toBe(true);
      expect(has(card(tree, 'Luigi’s'), 'javascript:alert(1)')).toBe(true);
    });

    it('CONTROL-DD25F9CC0041 a favorite with a web link gets an Open link to it in a new tab; one without gets none', () => {
      db.seed('family_favorites', [LASAGNA, LUIGIS]);
      const tree = screen();

      const links = nodes(card(tree, 'Grandma’s lasagna')).filter((node) => node.type === 'a');
      expect(links).toHaveLength(1);
      expect(text(links[0]).trim()).toBe(t('favoritesView.open'));
      expect(links[0].props.href).toBe('https://recipes.example/lasagna');
      expect(links[0].props.target).toBe('_blank');
      expect(String(links[0].props.rel)).toContain('noreferrer');
      expect(nodes(card(tree, 'Luigi’s')).filter((node) => node.type === 'a')).toHaveLength(0);
    });

    it('CONTROL-5544EDB82105 the remove button asks first, removes only that favorite, and takes it off the screen', async () => {
      db.seed('family_favorites', [LASAGNA, LUIGIS]);
      const tree = screen();
      const remove = nodes(card(tree, 'Luigi’s')).filter((node) => node.type === 'button');
      expect(remove).toHaveLength(1);
      expect(remove[0].props['aria-label']).toBe(t('favoritesView.remove'));

      // Declined: nothing is written and the card stays.
      answer(false);
      await click(remove[0]);
      // Asked in the app's dialog, naming the favorite and saying it cannot be undone.
      expect(asked).toEqual([{ title: t('confirm.removeNamed', { name: 'Luigi’s' }), body: t('confirm.cannotBeUndone') }]);
      expect(asked[0].title).toBe('Remove “Luigi’s”?');
      expect(writes()).toEqual([]);
      expect(shown(screen())).toEqual(['Grandma’s lasagna', 'Luigi’s']);

      answer(true);
      await click(nodes(card(screen(), 'Luigi’s')).filter((node) => node.type === 'button')[0]);

      expect(asked).toHaveLength(2);
      expect(db.table('family_favorites').map((row) => row.id)).toEqual(['fav-1']);
      expect(h.toasts.success).toEqual([t('favoritesView.removed')]);
      const after = screen();
      expect(shown(after)).toEqual(['Grandma’s lasagna']);
      expect(byName(after, 'All (1)', 'button')).toBeTruthy();
    });

    it('a remove the database fails or refuses is reported, not toasted as removed, and the card stays', async () => {
      db.seed('family_favorites', [LASAGNA]);
      faultOn = (table, calls) => (table === 'family_favorites' && calls.some((c) => c.method === 'delete') ? fail : null);
      await click(byName(screen(), t('favoritesView.remove'), 'button'));
      expect(h.toasts.error).toEqual([failed]);
      expect(db.table('family_favorites')).toHaveLength(1);
      expect(shown(screen())).toEqual(['Grandma’s lasagna']);

      // A delete that matched no row (RLS, or the row is already gone) is not "removed" either.
      faultOn = null;
      await db.from('family_favorites').delete().eq('id', 'fav-1');
      await click(byName(screen(), t('favoritesView.remove'), 'button'));
      expect(h.toasts.error).toEqual([failed, t('errors.thatChangeWasNotSaved')]);
      expect(h.toasts.success).toEqual([]);
    });
  });

  describe('the Add favorite dialog', () => {
    it('CONTROL-748C7B9C2999 opens as a dialog titled Add favorite with name, kind, rating, link and notes, all empty but the kind', async () => {
      expect(dialogs(screen())).toHaveLength(0);

      const tree = await openAdd();

      expect(dialogs(tree).map((node) => node.props['aria-label'])).toEqual([t('favorites.addFavorite')]);
      const open = dialogs(tree)[0];
      expect(field(open, t('favorites.name')).props.value).toBe('');
      expect(field(open, t('favorites.kind')).props.value).toBe('recipe');
      expect(field(open, t('favorites.rating')).props.value).toBe('');
      expect(field(open, t('favorites.link')).props.value).toBe('');
      expect(field(open, t('favorites.notes')).props.value).toBe('');
    });

    it('CONTROL-C49F1E85CCE2 closing the dialog (Escape, the scrim, its X) takes it away without saving what was typed', async () => {
      change(field(await openAdd(), t('favorites.name')), 'Half typed');
      const open = dialogs(screen());
      expect(open).toHaveLength(1);

      (open[0].props.onClose as () => void)();

      expect(dialogs(screen())).toHaveLength(0);
      expect(writes()).toEqual([]);
      expect(db.table('family_favorites')).toEqual([]);
    });

    it('CONTROL-5BB4BB6C3503 Cancel is a plain button that closes the dialog and saves nothing', async () => {
      change(field(await openAdd(), t('favorites.name')), 'Never mind');
      const cancel = byName(form(screen()), t('favorites.cancel'), 'button');
      expect(cancel.props.type).toBe('button');

      await click(cancel);

      expect(dialogs(screen())).toHaveLength(0);
      expect(db.table('family_favorites')).toEqual([]);
      expect(writes()).toEqual([]);
    });

    it('CONTROL-9675AA4F02D2 the Name field is required, shows what is typed, and is saved trimmed', async () => {
      const name = field(await openAdd(), t('favorites.name'));
      expect(name.type).toBe('input');
      expect(name.props.required).toBe(true);
      expect(name.props.placeholder).toBe(t('favoritesView.grandmaSLasagna'));

      change(name, '  Taco Tuesday  ');
      expect(field(screen(), t('favorites.name')).props.value).toBe('  Taco Tuesday  ');
      await submit(form(screen()));

      expect(db.table('family_favorites').map((row) => row.name)).toEqual(['Taco Tuesday']);
      expect(shown(screen())).toEqual(['Taco Tuesday']);
    });

    it('CONTROL-A17605EBE270 the Kind select offers the six kinds and the chosen one is saved and shown on the card', async () => {
      const kind = field(await openAdd(), t('favorites.kind'));
      expect(kind.type).toBe('select');
      expect(optionValues(kind)).toEqual(['recipe', 'restaurant', 'meal', 'snack', 'drink', 'other']);
      expect(nodes(kind.props.children as ReactNode).filter((node) => node.type === 'option').map((node) => text(node)))
        .toEqual(['Recipe', 'Restaurant', 'Meal', 'Snack', 'Drink', 'Other']);

      change(kind, 'drink');
      expect(field(screen(), t('favorites.kind')).props.value).toBe('drink');
      change(field(screen(), t('favorites.name')), 'Hot chocolate');
      await submit(form(screen()));

      expect(db.table('family_favorites')).toEqual([expect.objectContaining({ name: 'Hot chocolate', kind: 'drink' })]);
      const tree = screen();
      expect(has(card(tree, 'Hot chocolate'), 'Drink')).toBe(true);
      expect(byName(tree, '🥤 Drink (1)', 'button')).toBeTruthy();
    });

    it('CONTROL-32BA23AC0709 the Rating select offers none or one to five stars, and the chosen rating is saved as a number and drawn as stars', async () => {
      const rating = field(await openAdd(), t('favorites.rating'));
      expect(rating.type).toBe('select');
      expect(optionValues(rating)).toEqual(['', '5', '4', '3', '2', '1']);

      change(rating, '3');
      expect(field(screen(), t('favorites.rating')).props.value).toBe('3');
      change(field(screen(), t('favorites.name')), 'Corner bakery');
      await submit(form(screen()));

      expect(db.table('family_favorites')).toEqual([expect.objectContaining({ name: 'Corner bakery', rating: 3 })]);
      expect(filledStars(card(screen(), 'Corner bakery'))).toBe(3);
    });

    it('CONTROL-5951D9643661 the Link field is optional and a web link typed into it is saved and becomes the card’s Open link', async () => {
      const link = field(await openAdd(), t('favorites.link'));
      expect(link.type).toBe('input');
      expect(link.props.required).toBeUndefined();

      change(link, '  https://luigis.example/menu  ');
      expect(field(screen(), t('favorites.link')).props.value).toBe('  https://luigis.example/menu  ');
      change(field(screen(), t('favorites.name')), 'Luigi’s');
      await submit(form(screen()));

      expect(db.table('family_favorites')).toEqual([expect.objectContaining({ name: 'Luigi’s', ref_url: 'https://luigis.example/menu' })]);
      const links = nodes(card(screen(), 'Luigi’s')).filter((node) => node.type === 'a');
      expect(links.map((node) => node.props.href)).toEqual(['https://luigis.example/menu']);
    });

    it('a link typed without https:// is saved as a web link the card can open', async () => {
      change(field(await openAdd(), t('favorites.link')), 'www.luigis.example/menu');
      change(field(screen(), t('favorites.name')), 'Luigi’s');

      await submit(form(screen()));

      expect(h.toasts.error).toEqual([]);
      expect(db.table('family_favorites')).toEqual([expect.objectContaining({ name: 'Luigi’s', ref_url: 'https://www.luigis.example/menu' })]);
      const links = nodes(card(screen(), 'Luigi’s')).filter((node) => node.type === 'a');
      expect(links.map((node) => node.props.href)).toEqual(['https://www.luigis.example/menu']);
    });

    it.each([
      ['words that are not an address', 'ask grandma for the card'],
      ['a script link', 'javascript:alert(1)'],
      ['a link with a password in it', 'https://ada:secret@luigis.example/'],
      ['a single word', 'lasagna'],
    ])('a link that is not a web address (%s) is refused with a reason, before anything is written', async (_what, typed) => {
      change(field(await openAdd(), t('favorites.link')), typed);
      change(field(screen(), t('favorites.name')), 'Luigi’s');

      await submit(form(screen()));

      expect(h.toasts.error).toEqual(['That link isn’t a web address. Use one that starts with https://, or leave it empty.']);
      expect(h.toasts.error).toEqual([t('favoritesView.linkMustBeWeb')]);
      expect(h.toasts.success).toEqual([]);
      expect(writes()).toEqual([]);
      const still = screen();
      expect(dialogs(still)).toHaveLength(1);
      expect(field(still, t('favorites.link')).props.value).toBe(typed);
      expect(submitButton(still)[0].props.disabled).toBe(false);
    });

    it('CONTROL-0B9B5E927391 the Notes box is optional and what is typed is saved trimmed and shown on the card', async () => {
      const notes = field(await openAdd(), t('favorites.notes'));
      expect(notes.type).toBe('textarea');
      expect(notes.props.placeholder).toBe(t('favoritesView.whyTheFamilyLovesIt'));

      change(notes, '  Ask for the corner booth  ');
      expect(field(screen(), t('favorites.notes')).props.value).toBe('  Ask for the corner booth  ');
      change(field(screen(), t('favorites.name')), 'Diner');
      await submit(form(screen()));

      expect(db.table('family_favorites')).toEqual([expect.objectContaining({ name: 'Diner', notes: 'Ask for the corner booth' })]);
      expect(has(card(screen(), 'Diner'), 'Ask for the corner booth')).toBe(true);
    });

    it('CONTROL-E12155D54FEC submitting the form saves the favorite for this family, member and user, says so, closes the dialog and shows it first', async () => {
      db.seed('family_favorites', [LUIGIS]);
      await openAdd();
      change(field(screen(), t('favorites.name')), 'Pho night');
      change(field(screen(), t('favorites.kind')), 'meal');
      change(field(screen(), t('favorites.rating')), '5');
      change(field(screen(), t('favorites.link')), 'https://pho.example/');
      change(field(screen(), t('favorites.notes')), 'Extra basil');

      await submit(form(screen()));

      const saved = db.table('family_favorites').filter((row) => row.id !== 'fav-2');
      expect(saved).toEqual([expect.objectContaining({
        family_id: FAMILY, member_id: 'member-1', created_by: 'user-1',
        name: 'Pho night', kind: 'meal', rating: 5, ref_url: 'https://pho.example/', notes: 'Extra basil',
      })]);
      expect(writes()).toHaveLength(1);
      expect(h.toasts.success).toEqual([t('favoritesView.favoriteAdded')]);
      expect(h.toasts.error).toEqual([]);
      const tree = screen();
      expect(dialogs(tree)).toHaveLength(0);
      expect(shown(tree)).toContain('Pho night');
      expect(shown(tree)).toContain('Luigi’s');
      expect(byName(tree, 'All (2)', 'button')).toBeTruthy();
    });

    it('a favorite left without rating, link or notes is saved with those empty, not as blank text', async () => {
      await openAdd();
      change(field(screen(), t('favorites.name')), 'Plain toast');
      change(field(screen(), t('favorites.notes')), '   ');
      change(field(screen(), t('favorites.link')), '   ');

      await submit(form(screen()));

      expect(db.table('family_favorites')).toEqual([expect.objectContaining({ name: 'Plain toast', kind: 'recipe', rating: null, notes: null, ref_url: null })]);
      expect(nodes(card(screen(), 'Plain toast')).filter((node) => node.type === 'a')).toHaveLength(0);
    });

    it('CONTROL-6B7C78E27BB1 the Add button is the form’s submit, is disabled until there is a name, and is busy while the save is in flight', async () => {
      const blank = submitButton(await openAdd());
      expect(blank).toHaveLength(1);
      expect(text(blank[0]).trim()).toBe('Add');
      expect(blank[0].props.disabled).toBe(true);

      change(field(screen(), t('favorites.name')), '   ');
      expect(submitButton(screen())[0].props.disabled).toBe(true);
      // Enter in the name field still submits the form: a blank name is refused before anything is written.
      await submit(form(screen()));
      expect(h.toasts.error).toEqual([t('favoritesView.addAName')]);
      expect(writes()).toEqual([]);
      expect(dialogs(screen())).toHaveLength(1);

      change(field(screen(), t('favorites.name')), 'Ramen');
      const ready = submitButton(screen())[0];
      expect(ready.props.disabled).toBe(false);
      expect(ready.props['data-loading']).toBe(false);

      // While the insert is in flight the button is busy, so a second tap cannot save it twice.
      const inFlight: Node[] = [];
      faultOn = (table, calls) => {
        if (table === 'family_favorites' && calls.some((c) => c.method === 'insert')) inFlight.push(submitButton(screen())[0]);
        return null;
      };
      await submit(form(screen()));

      expect(inFlight).toHaveLength(1);
      expect(inFlight[0].props.disabled).toBe(true);
      expect(inFlight[0].props['data-loading']).toBe(true);
      expect(db.table('family_favorites').map((row) => row.name)).toEqual(['Ramen']);
      expect(shown(screen())).toEqual(['Ramen']);
    });

    it('a save the database fails is reported, leaves the dialog open with what was typed, and can be retried', async () => {
      await openAdd();
      change(field(screen(), t('favorites.name')), 'Dumplings');
      faultOn = (table, calls) => (table === 'family_favorites' && calls.some((c) => c.method === 'insert') ? fail : null);

      await submit(form(screen()));

      expect(h.toasts.error).toEqual([failed]);
      expect(h.toasts.success).toEqual([]);
      expect(db.table('family_favorites')).toEqual([]);
      const still = screen();
      expect(dialogs(still)).toHaveLength(1);
      expect(field(still, t('favorites.name')).props.value).toBe('Dumplings');
      expect(submitButton(still)[0].props.disabled).toBe(false);
      expect(shown(still)).toEqual([]);

      faultOn = null;
      await submit(form(screen()));
      expect(db.table('family_favorites').map((row) => row.name)).toEqual(['Dumplings']);
      expect(dialogs(screen())).toHaveLength(0);
      expect(shown(screen())).toEqual(['Dumplings']);
    });
  });
});
