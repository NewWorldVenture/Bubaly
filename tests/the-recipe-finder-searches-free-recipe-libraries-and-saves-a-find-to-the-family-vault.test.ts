// app/(app)/dashboard/recipes/discover/discover-client.tsx — the recipe finder.
// A member types a dish into the search box and submits the form; the client
// asks GET /api/recipes/search and lays out a card per recipe, each with a
// "Save to vault" button that calls the saveDiscoveredRecipe server action. A
// back arrow returns to the Recipes page.
//
// The REAL DiscoverClient, rendered with tests/helpers/module-harness.tsx. Only
// module boundaries are replaced: the network (fetch), the server action, the
// toast, the locale provider and next/link.
import { createElement, type ReactNode } from 'react';
import { existsSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { allByName, byName, click, form, has, nodes, render, settle, submit, change, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const action = vi.hoisted(() => ({ save: vi.fn() }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('@/app/(app)/dashboard/recipes/discover/actions', () => ({ saveDiscoveredRecipe: action.save }));

const { DiscoverClient } = await import('@/app/(app)/dashboard/recipes/discover/discover-client');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);

const TACOS = {
  sourceProvider: 'themealdb', sourceRecipeId: '52901', sourceUrl: 'https://example.invalid/tacos',
  attribution: 'Recipe from TheMealDB', name: 'Fish Tacos', category: 'Seafood', cuisine: 'Mexican',
  photoUrl: 'https://example.invalid/tacos.jpg', tags: ['tacos'],
  ingredients: [{ name: 'cod' }, { name: 'tortilla' }, { name: 'lime' }], instructions: [{ step: 1 }, { step: 2 }],
};
const STEW = {
  sourceProvider: 'themealdb', sourceRecipeId: '52777', sourceUrl: null,
  attribution: 'Recipe from TheMealDB', name: 'Bean Stew', category: 'Vegetarian', cuisine: null,
  photoUrl: null, tags: [],
  ingredients: [{ name: 'beans' }], instructions: [{ step: 1 }],
};

const fetchMock = vi.fn();
const screen = () => render(h.hooks, createElement(DiscoverClient));
const searchBox = (tree: ReturnType<typeof screen>): Node => {
  const found = nodes(tree).filter((n) => n.type === 'input' && n.props.placeholder === t('dashboardRecipesDiscoverDiscoverClient.tryChickenTacosPasta'));
  expect(found).toHaveLength(1);
  return found[0];
};
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const saveButtons = (tree: ReturnType<typeof screen>) => nodes(tree).filter((n) => n.type === 'button' && n.props.type !== 'submit');

async function searchFor(query: string): Promise<ReactNode> {
  change(searchBox(screen()), query);
  await submit(form(screen()));
  return screen();
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts = { success: [], error: [] };
  fetchMock.mockReset();
  action.save.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('the recipe finder', () => {
  it('CONTROL-197B29594C26 the back arrow is a named link to the Recipes page', () => {
    const tree = screen();
    const links = nodes(tree).filter((n) => n.type === 'a');
    expect(links).toHaveLength(1);
    const back = byName(tree, t('dashboardFood.recipes'), 'a');
    expect(back).toBe(links[0]);
    expect(t('dashboardFood.recipes')).toBe('Recipes');
    expect(back.props.href).toBe('/dashboard/recipes');
    expect(existsSync('app/(app)/dashboard/recipes/page.tsx')).toBe(true);
  });

  it('CONTROL-9C35AD363EEA the search box takes what the member types and that text, trimmed and encoded, is what is searched', async () => {
    fetchMock.mockResolvedValue(answer(200, { recipes: [TACOS] }));
    const box = searchBox(screen());
    expect(box.props.value).toBe('');
    change(box, '  fish & chips ');
    expect(searchBox(screen()).props.value).toBe('  fish & chips ');
    await submit(form(screen()));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('/api/recipes/search?q=fish%20%26%20chips');
  });

  it('CONTROL-678BCE2F302D submitting the search form lays out a card per recipe, says when nothing matched, ignores a blank query and reports a failed search', async () => {
    // Before any search: the invitation, not "no recipes".
    expect(has(screen(), t('dashboardRecipesDiscoverDiscoverClient.searchThousandsOfFreeRecipesAnd'))).toBe(true);

    // A blank query does not search.
    change(searchBox(screen()), '   ');
    await submit(form(screen()));
    expect(fetchMock).not.toHaveBeenCalled();

    // Two recipes: two cards with their details.
    fetchMock.mockResolvedValueOnce(answer(200, { recipes: [TACOS, STEW] }));
    let tree: ReactNode = await searchFor('tacos');
    expect(has(tree, 'Fish Tacos')).toBe(true);
    expect(has(tree, 'Bean Stew')).toBe(true);
    expect(has(tree, 'Mexican · Seafood')).toBe(true);
    expect(has(tree, '3 ingredients · 2 steps')).toBe(true);
    expect(nodes(tree).filter((n) => n.type === 'img').map((n) => n.props.alt)).toEqual(['Fish Tacos']);
    expect(saveButtons(tree)).toHaveLength(2);
    expect(has(tree, t('dashboardRecipesDiscoverDiscoverClient.searchThousandsOfFreeRecipesAnd'))).toBe(false);
    expect(h.toasts.error).toEqual([]);

    // Nothing matched.
    fetchMock.mockResolvedValueOnce(answer(200, { recipes: [] }));
    tree = await searchFor('zzzz');
    expect(has(tree, t('dashboardRecipesDiscoverDiscoverClient.noRecipesFoundTryAnotherSearch'))).toBe(true);
    expect(has(tree, 'Fish Tacos')).toBe(false);

    // Some sources answered: results shown, and a warning that they are partial.
    fetchMock.mockResolvedValueOnce(answer(200, { recipes: [STEW], partial: true }));
    tree = await searchFor('stew');
    expect(has(tree, 'Bean Stew')).toBe(true);
    expect(h.toasts.error).toEqual([t('discoverClient.someSourcesUnavailable')]);

    // The route refused: its message is toasted, and the screen is not "no recipes".
    fetchMock.mockResolvedValueOnce(answer(502, { error: 'Recipe search is down' }));
    tree = await searchFor('pasta');
    expect(h.toasts.error.at(-1)).toBe('Recipe search is down');
    expect(has(tree, 'Bean Stew')).toBe(false);
    expect(has(tree, t('dashboardRecipesDiscoverDiscoverClient.noRecipesFoundTryAnotherSearch'))).toBe(false);
    expect(has(tree, t('dashboardRecipesDiscoverDiscoverClient.searchThousandsOfFreeRecipesAnd'))).toBe(true);

    // The network failed outright.
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    tree = await searchFor('pasta');
    expect(h.toasts.error).toHaveLength(3);
    expect(h.toasts.error.at(-1)).not.toBe('Failed to fetch');
    expect(has(tree, t('dashboardRecipesDiscoverDiscoverClient.noRecipesFoundTryAnotherSearch'))).toBe(false);
  });

  it('CONTROL-BCB140F1826E the Search button submits the form and is disabled, reading Searching…, while a search runs', async () => {
    let tree = screen();
    const buttons = nodes(tree).filter((n) => n.type === 'button');
    expect(buttons).toHaveLength(1);
    const button = byName(tree, 'Search', 'button');
    expect(button).toBe(buttons[0]);
    expect(button.props.type).toBe('submit');
    expect(nodes(form(tree)).includes(button)).toBe(true);
    expect(button.props.disabled).toBe(false);

    let reply!: (r: Response) => void;
    fetchMock.mockReturnValueOnce(new Promise<Response>((resolve) => { reply = resolve; }));
    change(searchBox(screen()), 'curry');
    const running = (form(screen()).props.onSubmit as (e: unknown) => Promise<void>)({ preventDefault() {} });
    tree = screen();
    const busy = byName(tree, 'Searching…', 'button');
    expect(busy.props.type).toBe('submit');
    expect(busy.props.disabled).toBe(true);
    expect(allByName(tree, 'Search', 'button')).toHaveLength(0);

    reply(answer(200, { recipes: [STEW] }));
    await running;
    await settle();
    tree = screen();
    expect(byName(tree, 'Search', 'button').props.disabled).toBe(false);
    expect(has(tree, 'Bean Stew')).toBe(true);
  });

  it('CONTROL-8C827580F0BE Save to vault saves that recipe by provider and id, shows it Saved, and reports a refusal', async () => {
    fetchMock.mockResolvedValueOnce(answer(200, { recipes: [TACOS, STEW] }));
    let tree: ReactNode = await searchFor('dinner');
    const [tacosButton, stewButton] = saveButtons(tree);
    expect(saveButtons(tree).map((b) => b.props.disabled)).toEqual([false, false]);
    expect(byName(tree, 'Save to vault', 'button')).toBe(tacosButton);

    // While the action runs, that card's button is disabled; the other is not.
    let finish!: (v: unknown) => void;
    action.save.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    (stewButton.props.onClick as () => void)();
    tree = screen();
    expect(saveButtons(tree)[1].props.disabled).toBe(true);
    expect(saveButtons(tree)[0].props.disabled).toBeFalsy();
    finish({ ok: true, id: 'recipe-stew' });
    await settle();
    expect(action.save).toHaveBeenCalledWith({ provider: 'themealdb', sourceRecipeId: '52777' });
    tree = screen();
    expect(h.toasts.success).toEqual(['Saved to your family vault']);
    expect(saveButtons(tree)[1].props.disabled).toBe(true);
    expect(byName(tree, 'Saved', 'button')).toBe(saveButtons(tree)[1]);

    // A refusal: the action's message is toasted and the button stays usable.
    action.save.mockResolvedValueOnce({ ok: false, error: 'Could not load that recipe.' });
    await click(saveButtons(screen())[0]);
    expect(action.save).toHaveBeenLastCalledWith({ provider: 'themealdb', sourceRecipeId: '52901' });
    expect(h.toasts.error).toEqual(['Could not load that recipe.']);
    tree = screen();
    expect(saveButtons(tree)[0].props.disabled).toBeFalsy();
    expect(has(saveButtons(tree)[0], 'Save to vault')).toBe(true);

    // Already in the vault: said so, and shown Saved.
    action.save.mockResolvedValueOnce({ ok: true, id: 'recipe-tacos', already: true });
    await click(saveButtons(screen())[0]);
    expect(h.toasts.success.at(-1)).toBe('Already in your vault');
    tree = screen();
    expect(allByName(tree, 'Saved', 'button')).toHaveLength(2);
    expect(saveButtons(tree).every((b) => b.props.disabled === true)).toBe(true);
  });
  it('a search answered with a page that is not JSON says the search failed, not a JSON parser error', async () => {
    // A gateway timeout or a sign-in redirect answers HTML, not the route's JSON.
    fetchMock.mockResolvedValueOnce(new Response('<html>504 Gateway Time-out</html>', { status: 504, headers: { 'content-type': 'text/html' } }));
    let tree: ReactNode = await searchFor('tacos');
    expect(h.toasts.error).toEqual([t('discoverClient.searchFailed')]);
    expect(has(tree, t('dashboardRecipesDiscoverDiscoverClient.noRecipesFoundTryAnotherSearch'))).toBe(false);
    expect(byName(tree, 'Search', 'button').props.disabled).toBe(false);

    fetchMock.mockResolvedValueOnce(new Response('<html>Sign in</html>', { status: 200, headers: { 'content-type': 'text/html' } }));
    tree = await searchFor('tacos');
    expect(h.toasts.error).toEqual([t('discoverClient.searchFailed'), t('discoverClient.searchFailed')]);
    expect(has(tree, t('dashboardRecipesDiscoverDiscoverClient.searchThousandsOfFreeRecipesAnd'))).toBe(true);
  });

  it('a save whose server action throws (the network dropped) reports it and frees the button', async () => {
    fetchMock.mockResolvedValueOnce(answer(200, { recipes: [TACOS] }));
    let tree: ReactNode = await searchFor('tacos');
    action.save.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await click(saveButtons(tree)[0]);
    expect(action.save).toHaveBeenCalledWith({ provider: 'themealdb', sourceRecipeId: '52901' });
    expect(h.toasts.error).toHaveLength(1);
    expect(h.toasts.error[0]).not.toBe('Failed to fetch');
    expect(h.toasts.success).toEqual([]);
    tree = screen();
    expect(saveButtons(tree)[0].props.disabled).toBe(false);
    expect(has(saveButtons(tree)[0], 'Save to vault')).toBe(true);
  });
});
