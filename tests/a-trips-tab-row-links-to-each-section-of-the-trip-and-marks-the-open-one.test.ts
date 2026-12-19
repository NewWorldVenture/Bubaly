// components/vacations/trip-tabs.tsx — the row of section tabs the trip layout
// (app/(app)/dashboard/vacations/[id]/layout.tsx) draws under every trip's
// header. Each tab is a Next.js Link to one section of THIS trip; the tab whose
// route is open is drawn in the brand colours. It writes nothing, so there is
// no role to check: whoever can open the trip layout sees every tab.
//
// The real TripTabs, rendered with tests/helpers/module-harness.tsx. The
// module boundaries mocked are next/link (to a plain anchor) and
// next/navigation's usePathname (the route the browser is on).
import { existsSync } from 'node:fs';
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { allByName, byName, nodes, render, text } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const nav = vi.hoisted(() => ({ pathname: '/' }));

vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('next/navigation', () => ({ usePathname: () => nav.pathname }));

const { TripTabs } = await import('@/components/vacations/trip-tabs');

const TRIP = 'trip-7f3a';
const SECTIONS: Array<[string, string]> = [
  ['Overview', 'overview'],
  ['Itinerary', 'itinerary'],
  ['Travel', 'travel'],
  ['Lodging', 'lodging'],
  ['Activities', 'activities'],
  ['Budget', 'budget'],
  ['Packing', 'packing'],
  ['Documents', 'documents'],
  ['Family', 'family'],
  ['Emergency', 'emergency'],
  ['Weather', 'weather'],
  ['AI Concierge', 'ai-assistant'],
];

function row(pathname: string, tripId = TRIP) {
  nav.pathname = pathname;
  return render(h.hooks, createElement(TripTabs, { tripId }));
}
const isActive = (className: unknown) => String(className).includes('bg-brand text-brand-fg');

beforeEach(() => { resetHookSlots(h.hooks); });

describe("a trip's tab row", () => {
  it('CONTROL-CCE94DAF113A each section tab is one named link to that section of this trip, and the open section is the only one highlighted', () => {
    const tree = row(`/dashboard/vacations/${TRIP}/budget`);
    const navs = nodes(tree).filter((node) => node.type === 'nav');
    expect(navs).toHaveLength(1);

    const links = nodes(tree).filter((node) => node.type === 'a');
    expect(links).toHaveLength(SECTIONS.length);
    // In order, each tab is named by its label and points at its own section
    // of THIS trip, and a page exists at that route.
    expect(links.map((link) => [text(link).trim(), link.props.href])).toEqual(
      SECTIONS.map(([label, seg]) => [label, `/dashboard/vacations/${TRIP}/${seg}`]),
    );
    for (const [label, seg] of SECTIONS) {
      expect(allByName(tree, label, 'a')).toHaveLength(1);
      expect(byName(tree, label, 'a').props.href).toBe(`/dashboard/vacations/${TRIP}/${seg}`);
      expect(existsSync(`app/(app)/dashboard/vacations/[id]/${seg}/page.tsx`)).toBe(true);
    }

    // Budget is open: it alone carries the brand colours; the rest are muted.
    const budget = byName(tree, 'Budget', 'a');
    expect(isActive(budget.props.className)).toBe(true);
    expect(links.filter((link) => isActive(link.props.className))).toEqual([budget]);
    expect(String(byName(tree, 'Overview', 'a').props.className)).toContain('text-muted');
  });

  it('CONTROL-CCE94DAF113A moving to another section moves the highlight with it', () => {
    const onItinerary = row(`/dashboard/vacations/${TRIP}/itinerary`);
    expect(isActive(byName(onItinerary, 'Itinerary', 'a').props.className)).toBe(true);
    expect(isActive(byName(onItinerary, 'Budget', 'a').props.className)).toBe(false);

    const onConcierge = row(`/dashboard/vacations/${TRIP}/ai-assistant`);
    expect(isActive(byName(onConcierge, 'AI Concierge', 'a').props.className)).toBe(true);
    expect(isActive(byName(onConcierge, 'Itinerary', 'a').props.className)).toBe(false);
    expect(nodes(onConcierge).filter((node) => node.type === 'a' && isActive(node.props.className))).toHaveLength(1);
  });

  it("CONTROL-CCE94DAF113A another trip's section is not highlighted, and the links follow the trip they are drawn for", () => {
    const other = 'trip-other-91';
    const tree = row(`/dashboard/vacations/${other}/budget`);
    expect(nodes(tree).filter((node) => node.type === 'a' && isActive(node.props.className))).toHaveLength(0);

    const forOther = row(`/dashboard/vacations/${other}/budget`, other);
    expect(byName(forOther, 'Budget', 'a').props.href).toBe(`/dashboard/vacations/${other}/budget`);
    expect(isActive(byName(forOther, 'Budget', 'a').props.className)).toBe(true);
  });
});
