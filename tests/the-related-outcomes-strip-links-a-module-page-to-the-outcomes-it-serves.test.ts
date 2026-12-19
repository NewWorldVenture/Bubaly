// components/outcomes/related-outcomes.tsx — the strip of chips above a module
// page (Meals, Trips, Health, Bills, …) that names the outcomes the page is a
// step of. It is a server component with one kind of control: a link per
// related outcome, to the Outcomes page with that outcome selected. It writes
// nothing and takes no role, so there is nothing to refuse.
//
// The real RelatedOutcomes, with the real route-to-outcome engine and the real
// catalogues. Only the request (next/headers) and next/link are stood in for.
import { existsSync, readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { nodes, render, text } from './helpers/module-harness';
import { createHookSlots } from './helpers/hook-slots';
import { outcomeFromParam } from '@/lib/outcomes/launcher';

const request = vi.hoisted(() => ({ locale: undefined as string | undefined }));

vi.mock('next/headers', () => ({
  cookies: async () => ({ get: (name: string) => (name === 'bubaly-locale' && request.locale ? { value: request.locale } : undefined) }),
  headers: async () => ({ get: () => null }),
}));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));

const { RelatedOutcomes } = await import('@/components/outcomes/related-outcomes');

async function strip(href: string) {
  const element = await RelatedOutcomes({ href });
  expect(element).not.toBeNull();
  return render(createHookSlots(), element as ReactElement);
}

const links = (tree: Awaited<ReturnType<typeof strip>>) => nodes(tree).filter((node) => node.type === 'a');

/** Follow a chip the way the Outcomes page does: read ?outcome= and validate it. */
function landsOn(href: unknown) {
  const url = new URL(String(href), 'https://bubaly.test');
  expect(url.pathname).toBe('/dashboard/outcomes');
  return outcomeFromParam(url.searchParams.get('outcome'));
}

beforeEach(() => { request.locale = undefined; });

describe('the related outcomes strip', () => {
  it('CONTROL-814CF6C49B02 each chip is a link named for its outcome that opens the Outcomes page on that outcome', async () => {
    // The calendar is a step of three outcomes, so the chips must each land on
    // a different one, in the registry's order.
    const tree = await strip('/dashboard/calendar');
    const chips = links(tree);
    expect(chips.map((chip) => text(chip))).toEqual(['Run Today', 'Plan a Trip', 'Keep Everyone Healthy']);
    expect(chips.map((chip) => chip.props.href)).toEqual([
      '/dashboard/outcomes?outcome=run_today',
      '/dashboard/outcomes?outcome=plan_trip',
      '/dashboard/outcomes?outcome=stay_healthy',
    ]);
    expect(chips.map((chip) => landsOn(chip.props.href))).toEqual(['run_today', 'plan_trip', 'stay_healthy']);
    // The destination exists and honours the parameter the chip carries.
    expect(existsSync('app/(app)/dashboard/outcomes/page.tsx')).toBe(true);
    const page = readFileSync('app/(app)/dashboard/outcomes/page.tsx', 'utf8');
    expect(page).toContain('outcomeFromParam((await searchParams)?.outcome)');
    expect(page).toContain('initialOutcomeId={selectedOutcome}');
    // A chip is a plain link: no nested button, and a 44px touch target.
    for (const chip of chips) {
      expect(nodes(chip).filter((node) => node.type === 'button')).toHaveLength(0);
      expect(chip.props['aria-label']).toBeUndefined();
      expect(String(chip.props.className)).toContain('min-h-11');
    }
  });

  it('the strip is a labelled region whose visible caption matches its name, and the arrow adds nothing to the name of the chip', async () => {
    const tree = await strip('/dashboard/meals');
    const sections = nodes(tree).filter((node) => node.type === 'section');
    expect(sections).toHaveLength(1);
    expect(sections[0].props['aria-label']).toBe('Related outcomes');
    expect(text(tree)).toBe('Related outcomesFeed the Family');

    const html = renderToStaticMarkup(await RelatedOutcomes({ href: '/dashboard/meals' }) as ReactElement);
    expect(html.match(/<a /g)).toHaveLength(1);
    expect(html).toContain('href="/dashboard/outcomes?outcome=feed_family"');
    expect(html.match(/<svg /g)).toHaveLength(1);
    // The arrow carries no title or label of its own, so the link's accessible
    // name is the outcome title alone.
    expect(html).not.toMatch(/<title|aria-label="(?!Related outcomes")/);
    expect(html).toContain('>Feed the Family<svg ');
  });

  it('a page shows only its own outcomes: Meals and Trips get different single chips', async () => {
    const meals = links(await strip('/dashboard/meals'));
    const trips = links(await strip('/dashboard/trips/abc?tab=packing'));
    expect(meals.map((chip) => landsOn(chip.props.href))).toEqual(['feed_family']);
    expect(trips.map((chip) => landsOn(chip.props.href))).toEqual(['plan_trip']);
    expect(text(trips[0])).toBe('Plan a Trip');
  });

  it('renders nothing at all on a page that is a step of no outcome', async () => {
    expect(await RelatedOutcomes({ href: '/dashboard/not-a-module' })).toBeNull();
    expect(await RelatedOutcomes({ href: 'https://example.com/dashboard/meals' })).toBeNull();
  });

  it('the caption and the chip names follow the reader\'s chosen language while the destinations stay the same', async () => {
    request.locale = 'de-DE';
    const tree = await strip('/dashboard/calendar');
    const section = nodes(tree).filter((node) => node.type === 'section')[0];
    expect(section.props['aria-label']).toBe('Passende Vorhaben');
    const chips = links(tree);
    expect(chips.map((chip) => text(chip))).toEqual(['Den Tag organisieren', 'Eine Reise planen', 'Die Gesundheit aller im Blick behalten']);
    expect(chips.map((chip) => landsOn(chip.props.href))).toEqual(['run_today', 'plan_trip', 'stay_healthy']);
  });

  it('every page that mounts the strip passes a route that yields at least one chip', async () => {
    const mounts = ['bills', 'calendar', 'family-emergency', 'health', 'meals', 'school', 'trips', 'wishlists'];
    const counts: Record<string, number> = {};
    for (const name of mounts) {
      expect(readFileSync(`app/(app)/dashboard/${name}/page.tsx`, 'utf8')).toContain(`<RelatedOutcomes href="/dashboard/${name}" />`);
      counts[name] = links(await strip(`/dashboard/${name}`)).length;
    }
    expect(counts).toEqual({ bills: 1, calendar: 3, 'family-emergency': 1, health: 1, meals: 1, school: 1, trips: 1, wishlists: 1 });
  });
});
