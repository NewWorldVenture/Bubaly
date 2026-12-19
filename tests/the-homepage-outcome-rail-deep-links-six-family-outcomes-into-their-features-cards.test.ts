import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderServerPage, textOf } from './helpers/render-server-page';

// components/marketing/hero-outcomes.tsx, the homepage's outcome rail,
// rendered for real (next/link and the marketing primitives included). Only
// the server translator is replaced, with the real English catalogue, because
// next/headers has no request here.
vi.mock('@/lib/i18n/server', async () => {
  const { translate } = await import('@/lib/i18n/translate');
  const messages = JSON.parse(readFileSync('lib/i18n/messages/en-US.json', 'utf8')) as Record<string, string>;
  return { getTranslations: async () => (key: string, params?: Record<string, string | number>) => translate(messages, key, params) };
});

const { HeroOutcomes } = await import('@/components/marketing/hero-outcomes');
const { FeaturesReferencePage } = await import('@/components/marketing/reference-showcases');
const en = JSON.parse(readFileSync('lib/i18n/messages/en-US.json', 'utf8')) as Record<string, string>;
/** A catalogue string as textOf reads it back (React escapes ' and textOf unescapes it to ’). */
const said = (s: string) => s.replace(/'/g, '’');

type Anchor = { href: string; attrs: string; inner: string; name: string };

/** Every <a> in the markup, with its href, raw attributes, inner HTML and accessible name (its text). */
function anchors(html: string): Anchor[] {
  return [...html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)].map((m) => ({
    attrs: m[1],
    href: /\bhref="([^"]*)"/.exec(m[1])?.[1] ?? '',
    inner: m[2],
    name: textOf(m[2]),
  }));
}

/** The markup inside the rail's <nav>, found by its accessible name. */
function railOf(html: string): { label: string; inner: string } {
  const m = /<nav\b[^>]*aria-label="([^"]*)"[^>]*>([\s\S]*?)<\/nav>/.exec(html);
  if (!m) throw new Error('the outcome rail <nav> is not on the page');
  return { label: m[1], inner: m[2] };
}

/** The markup after the rail: the "when life gets bigger" row. */
function moreRowOf(html: string): string {
  const parts = html.split('</nav>');
  if (parts.length !== 2) throw new Error('expected exactly one outcome rail <nav> on the page');
  return parts[1];
}

/** The ids the live /features page carries, so a fragment can be checked against a real card. */
async function featureIds(): Promise<Set<string>> {
  const html = await renderServerPage(createElement(FeaturesReferencePage));
  return new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
}

const RAIL = [
  { href: '/features#smart-calendar', title: 'heroOutcomes.runToday', body: 'heroOutcomes.runTodayBody', proof: 'heroOutcomes.runTodayProof', asks: en['heroOutcomes.asksNothing'] },
  { href: '/features#tasks-chores', title: 'heroOutcomes.chores', body: 'heroOutcomes.choresBody', proof: 'heroOutcomes.choresProof', asks: en['heroOutcomes.choresAsks'] },
  { href: '/features#meal-planning', title: 'heroOutcomes.feedFamily', body: 'heroOutcomes.feedFamilyBody', proof: 'heroOutcomes.feedFamilyProof', asks: en['trustDomains.finances'] },
  { href: '/features#school-hub', title: 'heroOutcomes.school', body: 'heroOutcomes.schoolBody', proof: 'heroOutcomes.schoolProof', asks: en['trustDomains.finances'] },
  { href: '/features#health-medications', title: 'heroOutcomes.health', body: 'heroOutcomes.healthBody', proof: 'heroOutcomes.healthProof', asks: en['trustDomains.medical'] },
  { href: '/features#home-management', title: 'heroOutcomes.home', body: 'heroOutcomes.homeBody', proof: 'heroOutcomes.homeProof', asks: `${en['trustDomains.finances']}, ${en['trustDomains.banking']}` },
] as const;

describe('the homepage outcome rail', () => {
  it('each outcome card is a link that deep-links into the /features card for that outcome, named by its title, body, sample proof and what it asks first', async () => {
    const html = await renderServerPage(createElement(HeroOutcomes));
    const rail = railOf(html);
    expect(rail.label).toBe(en['root.exploreFamilyTools']);

    const links = anchors(rail.inner);
    // Exactly six links, in this order, and nothing else in the nav is a link.
    expect(links.map((a) => a.href)).toEqual(RAIL.map((r) => r.href));

    const ids = await featureIds();
    links.forEach((link, i) => {
      const want = RAIL[i];
      // The fragment lands on a real card on /features.
      expect(ids.has(link.href.split('#')[1])).toBe(true);
      expect(link.attrs).toMatch(/focus-ring/);
      // The accessible name carries the outcome, its sample proof (announced as
      // illustrative) and the "Asks first" line.
      expect(link.name.startsWith(said(en[want.title]))).toBe(true);
      expect(link.name).toContain(said(en[want.body]));
      expect(link.name).toContain(said(`${en['handledProof.sampleBadge']} ${en[want.proof]}`));
      expect(link.name).toContain(said(`${en['heroOutcomes.asksFirst']} ${want.asks}`));
      // A card's heading is an <h3> under the sr-only <h2> section title.
      expect(link.inner).toContain(`<h3 class="mt-3 text-xs font-semibold">${en[want.title].replace(/'/g, '&#x27;')}</h3>`);
    });

    // The health card's trust chip is a plain span inside its link, not a second link.
    expect(links[4].name).toContain(said(en['heroOutcomes.healthTrustChip']));
    expect(links.filter((a) => a.name.includes(said(en['heroOutcomes.healthTrustChip'])))).toHaveLength(1);
    expect(textOf(html)).toContain(said(en['heroOutcomes.title']));
    expect(textOf(html)).toContain(said(en['heroOutcomes.eyebrow']));
  });

  it('the "when life gets bigger" links name a trip, a celebration and the unexpected, and take the visitor to /features, outside the rail', async () => {
    const html = await renderServerPage(createElement(HeroOutcomes));
    const row = moreRowOf(html);
    expect(textOf(row).startsWith(said(en['heroOutcomes.moreTitle']))).toBe(true);

    const more = anchors(row).slice(0, 3);
    expect(more.map((a) => a.name)).toEqual([
      said(en['heroOutcomes.moreTrips']),
      said(en['heroOutcomes.moreCelebrate']),
      said(en['heroOutcomes.moreUnexpected']),
    ]);
    expect(more.map((a) => a.href)).toEqual(['/features', '/features', '/features']);
    for (const link of more) expect(link.attrs).toMatch(/min-h-11/);
    // None of them leaked into the rail's nav.
    expect(anchors(railOf(html).inner).map((a) => a.name)).not.toContain(said(en['heroOutcomes.moreTrips']));
  });

  it('the closing "Everything Bubaly handles" link takes the visitor to the whole /features page', async () => {
    const html = await renderServerPage(createElement(HeroOutcomes));
    const row = anchors(moreRowOf(html));
    expect(row).toHaveLength(4);
    const everything = row[3];
    expect(everything.href).toBe('/features');
    expect(everything.name).toBe(said(`${en['heroOutcomes.moreLink']} →`));
    expect(everything.attrs).toMatch(/min-h-11/);
    expect(everything.attrs).toMatch(/focus-ring/);

    // /features is a real page that leads with the outcome cards the rail names.
    const features = await renderServerPage(createElement(FeaturesReferencePage));
    expect(textOf(features)).toContain(said(en['featuresPage.byOutcome']));
  });
});
