// components/family/shell.tsx — the presentational pieces every module page is
// built from. Two of them are controls:
//   - a StatTile given an `href` is one link to that page (and a plain card
//     without one);
//   - a SectionCard given a `viewAllHref` carries a translated "View all" link
//     (components/family/view-all-link.tsx) beside its own action.
// Neither writes anything, so there is no role to refuse.
//
// The real components, rendered with tests/helpers/module-harness.tsx.
import { createElement, type ReactNode } from 'react';
import { Wallet } from 'lucide-react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { allByName, byName, nodes, render, text } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));

const { StatTile, SectionCard } = await import('@/components/family/shell');

beforeEach(() => { resetHookSlots(h.hooks); });

// children go in createElement's third argument, as JSX would pass them.
// The same SectionCard, typed so createElement accepts children as an argument.
type CardProps = Omit<Parameters<typeof SectionCard>[0], 'children'> & { children?: ReactNode };
const Card = SectionCard as (props: CardProps) => ReturnType<typeof SectionCard>;
const links = (tree: unknown) => nodes(tree as never).filter((node) => node.type === 'a');

describe('the module page shell', () => {
  it('CONTROL-239DE0AEEB9C a stat tile with an href is one link to that page, named by its value, label and sublabel', () => {
    const tree = render(h.hooks, createElement(StatTile, {
      label: 'Open bills', value: 7, icon: Wallet, href: '/dashboard/family-cfo/bills', sublabel: 'Review bills',
    }));
    const all = links(tree);
    expect(all).toHaveLength(1);
    const tile = all[0];
    expect(tile.props.href).toBe('/dashboard/family-cfo/bills');
    // The whole card is the link: its accessible text is the tile's own text.
    const name = text(tile);
    expect(name).toContain('7');
    expect(name).toContain('Open bills');
    expect(name).toContain('Review bills');
    expect(String(tile.props.className)).toContain('hover:bg-elevated');
    // No nested interactive element inside the link.
    expect(nodes(tile).filter((node) => node.type === 'a' || node.type === 'button')).toEqual([tile]);
  });

  it('CONTROL-239DE0AEEB9C a stat tile without an href is a plain card, not a link', () => {
    const tree = render(h.hooks, createElement(StatTile, { label: 'Members', value: 4, icon: Wallet }));
    expect(links(tree)).toHaveLength(0);
    expect(text(tree)).toContain('Members');
    expect(text(tree)).toContain('4');
    // No sublabel given: no "→" call to action either.
    expect(text(tree)).not.toContain('→');
  });

  it('CONTROL-CC09276C32F5 a section card with viewAllHref shows a translated View all link to that page beside its action', () => {
    const action = createElement('button', { type: 'button', 'aria-label': 'Add bill' });
    const tree = render(h.hooks, createElement(Card, {
      title: 'Bills', description: 'Due this month', action, viewAllHref: '/dashboard/family-cfo/bills',
    }, createElement('p', null, 'Body')));
    const viewAll = byName(tree, 'View all', 'a');
    expect(viewAll.props.href).toBe('/dashboard/family-cfo/bills');
    expect(allByName(tree, 'View all')).toHaveLength(1);
    // Its own action is still there, in the same row as the link.
    const add = byName(tree, 'Add bill', 'button');
    const row = nodes(tree).find((node) => node.type === 'div' && nodes(node).includes(viewAll) && nodes(node).includes(add)
      && String(node.props.className).includes('shrink-0'));
    expect(row).toBeDefined();
    expect(text(tree)).toContain('Bills');
    expect(text(tree)).toContain('Body');
  });

  it('CONTROL-CC09276C32F5 a section card without viewAllHref has no View all link', () => {
    const tree = render(h.hooks, createElement(Card, { title: 'Bills' }, createElement('p', null, 'Body')));
    expect(allByName(tree, 'View all')).toHaveLength(0);
    expect(links(tree)).toHaveLength(0);
  });
});
