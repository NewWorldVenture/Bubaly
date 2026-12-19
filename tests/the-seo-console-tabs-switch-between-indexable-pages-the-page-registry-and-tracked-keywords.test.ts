// app/(app)/admin/marketing/seo/seo-tabs.tsx — the tab switcher of the
// Marketing SEO console (/admin/marketing/seo). The page renders three panels
// on the server (Indexable pages, SEO Page Registry, Tracked keywords; the last
// two hold server-action forms) and hands them to this client component, which
// owns one thing: which panel is on screen. It writes nothing and takes no
// role, so there is no permission to refuse here; the page's actions gate
// themselves (requireMarketingAdmin).
//
// The real SeoTabs, rendered with tests/helpers/module-harness.tsx: first with
// fixture panels, then inside the real SeoPage against an in-memory database.
// Only module boundaries are replaced: the locale provider (the real en-US
// catalogue), the service client, the server translator, next/link, the
// marketing server actions and react-dom's form status.
import { createElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createInMemorySupabase, type InMemorySupabase } from './helpers/in-memory-supabase';
import { allByName, click, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const actions = vi.hoisted(() => ({
  addKeyword: vi.fn(), archiveSeoKeyword: vi.fn(), archiveSeoPage: vi.fn(), saveSeoPage: vi.fn(), updateSeoKeyword: vi.fn(),
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('react-dom', async (original) => ({ ...await original<object>(), useFormStatus: () => ({ pending: false }) }));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('@/lib/supabase/server', () => ({ createServiceClient: () => h.db }));
vi.mock('@/lib/i18n/server', async () => {
  const { SOURCE_MESSAGES } = await import('@/lib/i18n/messages');
  const { translate } = await import('@/lib/i18n/translate');
  return { getTranslations: async () => (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params) };
});
vi.mock('@/app/(app)/admin/marketing/actions', () => actions);

const { SeoTabs } = await import('@/app/(app)/admin/marketing/seo/seo-tabs');
const { default: SeoPage } = await import('@/app/(app)/admin/marketing/seo/page');
type SeoTab = { id: string; label: string; count?: number; panel: ReactNode };
type Tree = ReturnType<typeof render>;

/** A panel as the page builds one: a heading and a form with a field to type in. */
const panel = (heading: string, field: string) => createElement('section', null,
  createElement('h2', null, heading),
  createElement('form', null, createElement('input', { name: field, 'aria-label': `${heading} ${field}` })));

const THREE: SeoTab[] = [
  { id: 'indexable', label: 'Indexable pages', count: 10, panel: panel('INDEXABLE PANEL', 'note') },
  { id: 'registry', label: 'SEO Page Registry', count: 4, panel: panel('REGISTRY PANEL', 'title') },
  { id: 'keywords', label: 'Tracked keywords', count: 7, panel: panel('KEYWORDS PANEL', 'keyword') },
];

const tabsOf = (tree: Tree) => nodes(tree).filter((node) => node.props.role === 'tab');
/** The one tab with this accessible name (its label, then its count in brackets). */
function tab(tree: Tree, name: string): Node {
  const found = allByName(tree, name, 'button').filter((node) => node.props.role === 'tab');
  expect(found, `a tab named ${name}`).toHaveLength(1);
  return found[0];
}
const selected = (tree: Tree) => tabsOf(tree).map((node) => node.props['aria-selected']);
/** The panel on screen: the one tab panel that is not hidden. */
function shown(tree: Tree): Node {
  const open = nodes(tree).filter((node) => node.props.role === 'tabpanel' && !node.props.hidden);
  expect(open).toHaveLength(1);
  return open[0];
}

const panelsOf = (tree: Tree) => nodes(tree).filter((node) => node.props.role === 'tabpanel');
/** The one field with this accessible name, wherever in the page it is. */
function field(tree: Tree, name: string): Node {
  const found = allByName(tree, name, 'input');
  expect(found, `a field named ${name}`).toHaveLength(1);
  return found[0];
}

let db: InMemorySupabase;

beforeEach(() => {
  resetHookSlots(h.hooks);
  db = createInMemorySupabase();
  h.db = db;
  for (const action of Object.values(actions)) action.mockReset();
});

describe('the SEO console tabs', () => {
  const page = (tabs: SeoTab[]) => render(h.hooks, createElement(SeoTabs, { tabs }));

  it('CONTROL-D067BF4BCE2C each tab is a named type=button tab in the SEO sections tab list, and pressing one shows its panel, marks it selected and puts the others away', async () => {
    let tree = page(THREE);

    const lists = nodes(tree).filter((node) => node.props.role === 'tablist');
    expect(lists).toHaveLength(1);
    expect(lists[0].props['aria-label']).toBe('SEO sections');

    // Three tabs, in the order given, all inside the tab list; none can submit a form.
    const all = tabsOf(tree);
    expect(all.map((node) => text(node))).toEqual(['Indexable pages(10)', 'SEO Page Registry(4)', 'Tracked keywords(7)']);
    expect(tabsOf(lists[0])).toEqual(all);
    expect(all.map((node) => node.type)).toEqual(['button', 'button', 'button']);
    expect(all.map((node) => node.props.type)).toEqual(['button', 'button', 'button']);
    expect(all.map((node) => node.props.disabled)).toEqual([undefined, undefined, undefined]);

    // On arrival the first tab is open.
    expect(selected(tree)).toEqual([true, false, false]);
    expect(text(shown(tree))).toBe('INDEXABLE PANEL');

    await click(tab(tree, 'SEO Page Registry(4)'));
    tree = page(THREE);
    expect(selected(tree)).toEqual([false, true, false]);
    expect(text(shown(tree))).toBe('REGISTRY PANEL');
    // The selected tab is the one drawn as open.
    expect(tabsOf(tree).map((node) => String(node.props.className).includes('bg-surface/60'))).toEqual([false, true, false]);
    expect(tabsOf(tree).map((node) => String(node.props.className).includes('text-muted'))).toEqual([true, false, true]);

    await click(tab(tree, 'Tracked keywords(7)'));
    tree = page(THREE);
    expect(selected(tree)).toEqual([false, false, true]);
    expect(text(shown(tree))).toBe('KEYWORDS PANEL');

    await click(tab(tree, 'Indexable pages(10)'));
    tree = page(THREE);
    expect(selected(tree)).toEqual([true, false, false]);
    expect(text(shown(tree))).toBe('INDEXABLE PANEL');

    // Pressing the open tab again leaves it open.
    await click(tab(tree, 'Indexable pages(10)'));
    tree = page(THREE);
    expect(selected(tree)).toEqual([true, false, false]);
    expect(text(shown(tree))).toBe('INDEXABLE PANEL');
  });

  it('a tab shows its count in brackets after its label, grouped the way the reader writes numbers, zero included, and a tab given no count shows none', () => {
    const tree = page([
      { id: 'big', label: 'Registry', count: 1001, panel: 'A' },
      { id: 'none', label: 'Keywords', count: 0, panel: 'B' },
      { id: 'plain', label: 'Notes', panel: 'C' },
    ]);
    expect(tabsOf(tree).map((node) => text(node))).toEqual(['Registry(1,001)', 'Keywords(0)', 'Notes']);
    // The count is part of the tab itself, in its own muted span.
    const counts = tabsOf(tree).map((node) => nodes(node).filter((child) => child.type === 'span').map((child) => text(child)));
    expect(counts).toEqual([['(1,001)'], ['(0)'], []]);
  });

  it('the tab the operator opened stays open when the page comes back from a save with new counts and new panels', async () => {
    let tree = page(THREE);
    await click(tab(tree, 'SEO Page Registry(4)'));
    tree = page(THREE);
    expect(text(shown(tree))).toBe('REGISTRY PANEL');

    // What revalidatePath('/admin/marketing/seo') sends back after a page audit is added.
    const after: SeoTab[] = [THREE[0], { ...THREE[1], count: 5, panel: panel('REGISTRY PANEL WITH THE NEW AUDIT', 'title') }, THREE[2]];
    tree = page(after);
    expect(selected(tree)).toEqual([false, true, false]);
    expect(tabsOf(tree).map((node) => text(node))).toEqual(['Indexable pages(10)', 'SEO Page Registry(5)', 'Tracked keywords(7)']);
    expect(text(shown(tree))).toBe('REGISTRY PANEL WITH THE NEW AUDIT');
  });

  it('when the open tab is no longer offered, the first tab takes its place: selected and shown', async () => {
    let tree = page(THREE);
    await click(tab(tree, 'Tracked keywords(7)'));
    tree = page(THREE);
    expect(selected(tree)).toEqual([false, false, true]);

    tree = page(THREE.slice(0, 2));
    expect(tabsOf(tree).map((node) => text(node))).toEqual(['Indexable pages(10)', 'SEO Page Registry(4)']);
    expect(selected(tree)).toEqual([true, false]);
    expect(text(shown(tree))).toBe('INDEXABLE PANEL');
  });

  // Before the fix only the open tab's panel was rendered, so pressing another
  // tab unmounted the forms being left and with them whatever had been typed.
  it('leaving a tab keeps what was typed there: every panel stays in the page, in its place, and only the open one is shown', async () => {
    let tree = page(THREE);
    expect(panelsOf(tree).map((node) => node.key)).toEqual(['indexable', 'registry', 'keywords']);
    expect(panelsOf(tree).map((node) => node.props.hidden)).toEqual([false, true, true]);
    // Each panel holds its own form and field whether it is open or not.
    expect(panelsOf(tree).map((node) => nodes(node).filter((child) => child.type === 'input').map((child) => child.props.name)))
      .toEqual([['note'], ['title'], ['keyword']]);

    // The operator opens the registry, where the title field is.
    await click(tab(tree, 'SEO Page Registry(4)'));
    tree = page(THREE);
    expect(panelsOf(tree).map((node) => node.props.hidden)).toEqual([true, false, true]);
    expect(field(tree, 'REGISTRY PANEL title').props.name).toBe('title');
    expect(nodes(shown(tree))).toContain(field(tree, 'REGISTRY PANEL title'));

    // A look at the keywords: the registry panel is put away, not removed. It
    // is the same element under the same key in the same place, which is what
    // makes React keep its DOM, and an uncontrolled field keeps its text there.
    await click(tab(tree, 'Tracked keywords(7)'));
    tree = page(THREE);
    expect(text(shown(tree))).toBe('KEYWORDS PANEL');
    expect(panelsOf(tree).map((node) => node.key)).toEqual(['indexable', 'registry', 'keywords']);
    expect(panelsOf(tree).map((node) => node.props.hidden)).toEqual([true, true, false]);
    const registry = panelsOf(tree)[1];
    expect(registry.type).toBe('div');
    expect(nodes(registry)).toContain(field(tree, 'REGISTRY PANEL title'));
    expect(nodes(registry).filter((child) => child.type === 'form')).toHaveLength(1);

    // And back: the same panel, shown again.
    await click(tab(tree, 'SEO Page Registry(4)'));
    tree = page(THREE);
    expect(panelsOf(tree).map((node) => node.props.hidden)).toEqual([true, false, true]);
    expect(shown(tree).key).toBe('registry');
    expect(nodes(shown(tree))).toContain(field(tree, 'REGISTRY PANEL title'));
  });

  it('each tab names the panel it controls, and each panel is named by its tab', () => {
    const tree = page(THREE);
    const all = tabsOf(tree);
    const panels = panelsOf(tree);
    expect(all).toHaveLength(3);
    expect(panels).toHaveLength(3);
    const ids = [...all, ...panels].map((node) => node.props.id);
    expect(ids.map((id) => typeof id === 'string' && id.length > 0)).toEqual([true, true, true, true, true, true]);
    expect(new Set(ids).size).toBe(6);
    expect(all.map((node) => node.props['aria-controls'])).toEqual(panels.map((node) => node.props.id));
    expect(panels.map((node) => node.props['aria-labelledby'])).toEqual(all.map((node) => node.props.id));
    // The pairing follows the tab, not the position: each panel holds its own tab's content.
    expect(panels.map((node) => text(node))).toEqual(['INDEXABLE PANEL', 'REGISTRY PANEL', 'KEYWORDS PANEL']);
  });

  it('with no tabs there is an empty tab list and nothing in the panel area', () => {
    const tree = page([]);
    expect(nodes(tree).filter((node) => node.props.role === 'tablist')).toHaveLength(1);
    expect(tabsOf(tree)).toHaveLength(0);
    expect(text(tree)).toBe('');
  });
});

describe('the SEO console tabs on the real /admin/marketing/seo page', () => {
  const forms = (node: Node) => nodes(node).filter((child) => child.type === 'form').map((child) => child.props.action);

  beforeEach(() => {
    db.seed('marketing_seo_pages', [
      { id: 'seo-features', path: '/features', title: 'Features', meta_description: null, score: 72, status: 'active' },
      { id: 'seo-pricing', path: '/pricing', title: 'Pricing', meta_description: null, score: null, status: 'active' },
    ]);
    db.seed('marketing_seo_keywords', [
      { id: 'kw-1', keyword: 'family organizer app', intent: 'commercial', target_path: '/features', source: 'manual', status: 'tracking', created_at: '2026-10-01T00:00:00Z' },
      { id: 'kw-2', keyword: 'shared family calendar', intent: null, target_path: null, source: 'ai_suggestion', status: 'idea', created_at: '2026-10-02T00:00:00Z' },
      { id: 'kw-3', keyword: 'chore chart app', intent: 'informational', target_path: '/', source: 'manual', status: 'idea', created_at: '2026-10-03T00:00:00Z' },
    ]);
  });

  it('the three tabs carry the number of indexable pages, registry pages and tracked keywords, and each opens its own panel with its own forms', async () => {
    const seoPage = await SeoPage();
    let tree = render(h.hooks, seoPage);

    expect(nodes(tree).filter((node) => node.props.role === 'tablist').map((node) => node.props['aria-label'])).toEqual(['SEO sections']);
    expect(tabsOf(tree).map((node) => text(node))).toEqual(['Indexable pages(10)', 'SEO Page Registry(2)', 'Tracked keywords(3)']);

    // Indexable pages: the ten public routes and the sitemap and robots links; no form.
    expect(selected(tree)).toEqual([true, false, false]);
    let open = shown(tree);
    const links = nodes(open).filter((node) => node.type === 'a').map((node) => node.props.href);
    expect(links).toHaveLength(12);
    expect(links).toContain('/pricing');
    expect(links).toContain('/sitemap.xml');
    expect(links).toContain('/robots.txt');
    expect(forms(open)).toEqual([]);

    // SEO Page Registry: a save and an archive form per page audit, and the add form.
    await click(tab(tree, 'SEO Page Registry(2)'));
    tree = render(h.hooks, seoPage);
    expect(selected(tree)).toEqual([false, true, false]);
    open = shown(tree);
    expect(text(open)).toContain('2 tracked');
    expect(text(open)).toContain('/features');
    expect(forms(open)).toEqual([actions.saveSeoPage, actions.archiveSeoPage, actions.saveSeoPage, actions.archiveSeoPage, actions.saveSeoPage]);

    // Tracked keywords: an edit and an archive form per keyword, and the add form.
    await click(tab(tree, 'Tracked keywords(3)'));
    tree = render(h.hooks, seoPage);
    expect(selected(tree)).toEqual([false, false, true]);
    open = shown(tree);
    expect(text(open)).toContain('shared family calendar');
    expect(forms(open)).toEqual([
      actions.updateSeoKeyword, actions.archiveSeoKeyword,
      actions.updateSeoKeyword, actions.archiveSeoKeyword,
      actions.updateSeoKeyword, actions.archiveSeoKeyword,
      actions.addKeyword,
    ]);

    // Looking around saved nothing.
    for (const action of Object.values(actions)) expect(action).not.toHaveBeenCalled();
  });

  it('a page audit being edited is still in the page, put away, after a look at the keywords tab', async () => {
    const seoPage = await SeoPage();
    let tree = render(h.hooks, seoPage);
    await click(tab(tree, 'SEO Page Registry(2)'));
    tree = render(h.hooks, seoPage);
    // The audit form the operator is typing in: its title field, by its placeholder.
    const titles = (node: Node) => nodes(node).filter((child) => child.type === 'input' && child.props.name === 'title' && child.props.placeholder === 'SEO title');
    expect(titles(shown(tree)).map((node) => node.props.defaultValue)).toEqual(['Features', 'Pricing', undefined]);

    await click(tab(tree, 'Tracked keywords(3)'));
    tree = render(h.hooks, seoPage);
    expect(text(shown(tree))).toContain('Track a keyword');
    expect(panelsOf(tree).map((node) => node.props.hidden)).toEqual([true, true, false]);
    const registry = panelsOf(tree)[1];
    expect(registry.props['aria-labelledby']).toBe(tab(tree, 'SEO Page Registry(2)').props.id);
    expect(titles(registry).map((node) => node.props.defaultValue)).toEqual(['Features', 'Pricing', undefined]);
    expect(forms(registry)).toEqual([actions.saveSeoPage, actions.archiveSeoPage, actions.saveSeoPage, actions.archiveSeoPage, actions.saveSeoPage]);
    // The hidden registry's fields are not in the panel on screen.
    expect(titles(shown(tree))).toEqual([]);
  });
});
