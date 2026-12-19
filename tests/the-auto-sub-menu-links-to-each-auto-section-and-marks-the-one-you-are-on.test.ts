// components/auto/auto-subnav.tsx — the row of section links under the
// "Auto & Vehicles" heading (mounted by app/(app)/dashboard/auto/layout.tsx on
// every Auto page). It writes nothing and takes no role: the layout's
// requireFeature gate decides who reaches it. Its one control is the Link it
// renders per section, so this drives every one of them: where each goes, what
// it is called, and which one is marked as the page you are on.
//
// The real AutoSubnav, rendered with tests/helpers/module-harness.tsx.
import { existsSync, readFileSync } from 'node:fs';
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const route = vi.hoisted(() => ({ pathname: '/dashboard/auto' }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('next/navigation', () => ({ usePathname: () => route.pathname }));

const { AutoSubnav } = await import('@/components/auto/auto-subnav');

const SECTIONS = [
  ['Overview', '/dashboard/auto'],
  ['Vehicles', '/dashboard/auto/vehicles'],
  ['Licenses', '/dashboard/auto/licenses'],
  ['Registration & Inspection', '/dashboard/auto/registration'],
  ['Insurance', '/dashboard/auto/insurance'],
  ['Rentals', '/dashboard/auto/rentals'],
  ['Service', '/dashboard/auto/service'],
  ['Accident Help', '/dashboard/auto/accident'],
] as const;

function menu(pathname: string) {
  route.pathname = pathname;
  const tree = render(h.hooks, createElement(AutoSubnav));
  const navs = nodes(tree).filter((node) => node.type === 'nav');
  expect(navs).toHaveLength(1);
  const links = nodes(navs[0]).filter((node) => node.type === 'a');
  return { nav: navs[0], links };
}

const current = (links: Node[]) => links.filter((link) => link.props['aria-current'] !== undefined);

beforeEach(() => { resetHookSlots(h.hooks); });

describe('the Auto sub-menu', () => {
  it('CONTROL-3F1B0B8F8E01 each section link is named for its section and goes to that section\'s page, in menu order', () => {
    const { nav, links } = menu('/dashboard/auto');
    // The menu is a labelled navigation landmark holding only these links.
    expect(nav.props['aria-label']).toBe('Auto sections');
    expect(links.map((link) => [text(link), link.props.href])).toEqual(SECTIONS.map(([name, href]) => [name, href]));
    expect(nodes(nav).filter((node) => node.type === 'button')).toHaveLength(0);
    // Every destination is a real route under the layout that mounts the menu.
    expect(readFileSync('app/(app)/dashboard/auto/layout.tsx', 'utf8')).toContain('<AutoSubnav />');
    expect(links).toHaveLength(8);
    for (const link of links) {
      const href = String(link.props.href);
      expect(existsSync(`app/(app)${href}/page.tsx`), href).toBe(true);
      // No label is shown as a raw catalogue key.
      expect(text(link)).not.toContain('navLabel.');
    }
  });

  it('CONTROL-3F1B0B8F8E01 on the Auto overview only the Overview link is marked as the current page', () => {
    const { links } = menu('/dashboard/auto');
    expect(current(links).map((link) => text(link))).toEqual(['Overview']);
    expect(links[0].props['aria-current']).toBe('page');
    expect(String(links[0].props.className)).toContain('bg-brand text-brand-fg');
    expect(String(links[1].props.className)).not.toContain('bg-brand');
    expect(String(links[1].props.className)).toContain('text-muted');
  });

  it.each(SECTIONS.slice(1))('CONTROL-3F1B0B8F8E01 on the %s page only that link is marked current, and Overview is not', (name, href) => {
    const { links } = menu(href);
    const marked = current(links);
    expect(marked.map((link) => text(link))).toEqual([name]);
    expect(marked[0].props.href).toBe(href);
    expect(marked[0].props['aria-current']).toBe('page');
    expect(String(marked[0].props.className)).toContain('bg-brand text-brand-fg');
    // Overview's own address is a prefix of every section's; it must not light up.
    expect(links[0].props['aria-current']).toBeUndefined();
    expect(String(links[0].props.className)).not.toContain('bg-brand');
  });

  it('CONTROL-3F1B0B8F8E01 a page deeper inside a section keeps that section\'s link marked current', () => {
    const { links } = menu('/dashboard/auto/vehicles/veh-1/edit');
    expect(current(links).map((link) => text(link))).toEqual(['Vehicles']);
  });

  it('CONTROL-3F1B0B8F8E01 every link shows a focus ring for keyboard users', () => {
    const { links } = menu('/dashboard/auto/insurance');
    expect(links).toHaveLength(8);
    expect(links.every((link) => String(link.props.className).includes('focus-ring'))).toBe(true);
  });

  // The landmark's name is what a screen reader announces for the whole menu.
  // "Auto" is the car here: six catalogues had it as "automatic sections".
  it.each([
    ['de-DE', 'Fahrzeugbereiche'],
    ['es-ES', 'Secciones de vehículos'],
    ['fr-FR', 'Sections des véhicules'],
    ['it-IT', 'Sezioni dei veicoli'],
    ['nl-NL', 'Voertuigsecties'],
    ['pt-PT', 'Secções de veículos'],
  ])('the menu is announced as the vehicle sections in %s, not as "automatic sections"', (code, name) => {
    const catalogue = JSON.parse(readFileSync(`lib/i18n/messages/${code}.json`, 'utf8')) as Record<string, string>;
    const label = catalogue['autoSubnav.autoSections'];
    expect(label).not.toMatch(/automat|automát/i);
    expect(label).toBe(name);
    // The component still names the landmark from this key.
    expect(readFileSync('components/auto/auto-subnav.tsx', 'utf8')).toContain("aria-label={t('autoSubnav.autoSections')}");
  });
});
