// components/twin/graph-completeness-card.tsx — the card at the top of the
// knowledge-graph page. It scores how much Bubaly knows about the household
// and lists, as links, the missing facts that would raise the score. When the
// score could not be read it says so and offers a "Try again" link instead.
//
// The real async server component is awaited and its tree read with
// tests/helpers/module-harness.tsx; the score comes from the real
// graphCompleteness() over a household snapshot. Only the request-bound
// translation loader is replaced, with the real English catalogue.
import { existsSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { allByName, byName, nodes, text } from './helpers/module-harness';
import { renderServerPage, textOf } from './helpers/render-server-page';
import { createElement } from 'react';

vi.mock('@/lib/i18n/server', async () => {
  const { SOURCE_MESSAGES, translate } = await import('@/lib/i18n/messages');
  return { getTranslations: async () => (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params) };
});

const { GraphCompletenessCard } = await import('@/components/twin/graph-completeness-card');
const { graphCompleteness, slotsUnreadBy, EMPTY_COMPLETENESS_SNAPSHOT } = await import('@/lib/twin/completeness');

type Completeness = ReturnType<typeof graphCompleteness>;

const card = (completeness: Completeness | null, retryHref = '/dashboard/graph') =>
  GraphCompletenessCard({ completeness, retryHref });

const routeExists = (href: string) => existsSync(`app/(app)${href}/page.tsx`);

// A household with a home and a routine for Ada, but no accounts; Ada has no
// birthday; the second member has no name and nothing linked.
const household = graphCompleteness({
  ...EMPTY_COMPLETENESS_SNAPSHOT,
  members: [
    { id: 'm-ada', name: 'Ada', birthday: null },
    { id: 'm-two', name: '  ', birthday: '2015-04-02' },
  ],
  places: [{ id: 'p1' }],
  routines: [{ id: 'r1', member_id: 'm-ada' }],
});

describe('the graph completeness card', () => {
  it('CONTROL-DF7E61153736 the Try again link in the could-not-score alert reloads the page it was given', async () => {
    const tree = await card(null, '/dashboard/graph?retry=1');
    const alert = nodes(tree).find((node) => node.props.role === 'alert');
    expect(alert).toBeDefined();
    expect(text(alert)).toContain('We could not score what Bubaly knows about your household.');
    // No score is drawn on rows that were not read.
    expect(text(tree)).not.toMatch(/Bubaly knows \d+%/);

    const links = nodes(tree).filter((node) => node.type === 'a');
    expect(links).toHaveLength(1);
    const retry = byName(tree, 'Try again', 'a');
    expect(retry).toBe(links[0]);
    expect(nodes(alert).includes(retry)).toBe(true);
    expect(retry.props.href).toBe('/dashboard/graph?retry=1');

    // As mounted: the graph page passes its own route, which exists.
    const mounted = await card(null);
    expect(byName(mounted, 'Try again', 'a').props.href).toBe('/dashboard/graph');
    expect(routeExists('/dashboard/graph')).toBe(true);
    expect(textOf(await renderServerPage(createElement(GraphCompletenessCard, { completeness: null, retryHref: '/dashboard/graph' })))).toContain('Try again');
  });

  it('CONTROL-6DFE662D3060 each missing-fact link is named for the fact (and member) and goes to the page that fills it', async () => {
    // household: members, home_place, routines filled; accounts missing (1/4)
    // Ada: name, linked filled; birthday missing. Second: birthday filled; name, linked missing.
    expect(household).toMatchObject({ filled: 6, expected: 10, score: 60 });
    const tree = await card(household);
    expect(text(tree)).toContain('Bubaly knows 60% of your household');
    expect(text(tree)).toContain('6 of 10 facts filled in');
    expect(text(tree)).toContain('Optional — what would help most');
    expect(nodes(tree).some((node) => node.props.role === 'alert')).toBe(false);

    const links = nodes(tree).filter((node) => node.type === 'a');
    expect(links.map((link) => [text(link).trim(), link.props.href])).toEqual([
      ['Where the money sits', '/dashboard/family-cfo'],
      ['A birthday for Ada', '/dashboard/family'],
      ['A name Bubaly can use', '/dashboard/family'],
      ['Something they do', '/dashboard/graph'],
    ]);
    expect(byName(tree, 'A birthday for Ada', 'a').props.href).toBe('/dashboard/family');
    expect(links.map((link) => routeExists(String(link.props.href)))).toEqual([true, true, true, true]);
  });

  it('CONTROL-6DFE662D3060 shows at most five missing-fact links, household gaps first', async () => {
    const empty = graphCompleteness({
      ...EMPTY_COMPLETENESS_SNAPSHOT,
      members: [{ id: 'a', name: 'Bo' }, { id: 'b', name: 'Cy' }],
    });
    expect(empty.missing.length).toBeGreaterThan(5);
    const tree = await card(empty);
    const links = nodes(tree).filter((node) => node.type === 'a');
    expect(links.map((link) => text(link).trim())).toEqual([
      'Where home is',
      'The week’s routines',
      'Where the money sits',
      'A birthday for Bo',
      'Something they do for Bo',
    ]);
  });

  it('CONTROL-6DFE662D3060 a guest is not linked to the money or home pages it is sent away from', async () => {
    const guest = graphCompleteness(EMPTY_COMPLETENESS_SNAPSHOT, { omit: slotsUnreadBy('guest') });
    const tree = await card(guest);
    expect(allByName(tree, 'Where the money sits', 'a')).toHaveLength(0);
    expect(allByName(tree, 'Where home is', 'a')).toHaveLength(0);
    expect(nodes(tree).filter((node) => node.type === 'a').map((link) => link.props.href)).toEqual(['/dashboard/family', '/dashboard/family-coo']);
  });

  it('a complete household gets no links, just the all-known line and a full bar', async () => {
    const full: Completeness = { score: 100, filled: 4, expected: 4, missing: [] };
    const tree = await card(full);
    expect(nodes(tree).filter((node) => node.type === 'a')).toHaveLength(0);
    expect(text(tree)).toContain('Bubaly has everything it expects to know.');
    expect(text(tree)).not.toContain('Optional — what would help most');
    expect(nodes(tree).some((node) => (node.props.style as { width?: string } | undefined)?.width === '100%')).toBe(true);
  });
});
