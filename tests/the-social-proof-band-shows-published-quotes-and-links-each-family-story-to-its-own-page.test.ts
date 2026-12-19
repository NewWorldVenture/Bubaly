// components/marketing/social-proof-band.tsx — the homepage's "What families
// say" band (app/(marketing)/page.tsx). It is a server component with no
// handlers. Its one control is the title of each published family story, which
// is a link to that story's own page, /customers/<slug>. A visitor "uses" it by
// the browser following the href, so each test locates the link by its
// accessible name, asserts where it leads, and then opens the REAL story page
// with the params Next's App Router hands it for that address.
//
// Real: SocialProofBand, both public readers it calls
// (lib/marketing/reputation-server.ts and lib/marketing/stats.ts), the story
// page and its reader, lib/i18n/server and the catalogues, rendered with
// tests/helpers/module-harness.tsx.
//
// Mocked, the module boundaries only: the database (an in-memory Supabase
// behind createServiceClient, and the anonymous supabase-js client that
// answers public_stats()), next/cache, next/headers (the visitor's locale
// cookie), next/navigation's notFound and next/link.
import { existsSync } from 'node:fs';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { allByName, byName, expand, nodes, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import { createInMemorySupabase, withFaults, type InMemorySupabase } from './helpers/in-memory-supabase';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const request = vi.hoisted(() => ({ locale: 'en-US', families: 0, rpcs: [] as string[] }));

vi.mock('next/headers', () => ({
  cookies: async () => ({ get: (name: string) => (name === 'bubaly-locale' ? { name, value: request.locale } : undefined) }),
  headers: async () => ({ get: () => null }),
}));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
// Every read goes to the database: what the cache keeps is not the subject.
vi.mock('next/cache', () => ({ unstable_cache: (read: unknown) => read }));
vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('NEXT_NOT_FOUND'); } }));
vi.mock('@/lib/supabase/server', () => ({ createServiceClient: () => h.db }));
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    rpc: (name: string) => {
      request.rpcs.push(name);
      const reply = Promise.resolve({ data: [{ families: request.families, members: request.families * 3, tasks_completed: 0 }], error: null });
      return Object.assign(reply, { abortSignal: () => reply });
    },
  }),
}));

const { SocialProofBand } = await import('@/components/marketing/social-proof-band');
const { default: StoryPage } = await import('@/app/(marketing)/customers/[slug]/page');

// The reader lists the newest story first, so NEWER's card and link come first.
const NEWER = {
  id: 'story-newer', title: 'One list ended the morning scramble', slug: 'morning-scramble', industry: null,
  customer_name: 'The Example family', summary: 'School mornings now run from one checklist.',
  body: 'Nobody asks where the sports kit is any more.', result_metric: 'No missed school forms this term',
  is_published: true, verified_at: null, created_at: '2026-09-14T10:00:00.000Z',
};
const OLDER = {
  id: 'story-older', title: 'Three calendars became one shared week', slug: 'the-fixture-family', industry: null,
  customer_name: 'The Fixture family', summary: 'Both parents see the same week on every phone.',
  body: 'We used to spend Sunday night comparing three calendars.', result_metric: 'About two hours saved each week',
  is_published: true, verified_at: null, created_at: '2026-08-03T10:00:00.000Z',
};
const QUOTE = {
  id: 'quote-rated', author_name: 'Synthetic Parent', author_role: 'Parent of two', company: 'Example Co',
  quote: 'Our week finally fits on one screen.', rating: 4, is_published: true, sort_order: 1,
};

let db: InMemorySupabase;
const logged = vi.spyOn(console, 'error');

async function band(): Promise<ReactNode> {
  return expand(await SocialProofBand(), h.hooks);
}

/**
 * Open an address the way Next's App Router does. The route matcher decodes the
 * path segment, and app-render hands the page that value encoded again
 * (getParamValue in next/dist/shared/lib/router/utils/get-dynamic-param.js).
 */
async function open(href: string): Promise<ReactNode> {
  const url = new URL(href, 'https://www.bubaly.com');
  const [, section, segment, ...deeper] = url.pathname.split('/');
  expect([section, deeper.length, url.search, url.hash]).toEqual(['customers', 0, '', '']);
  const slug = encodeURIComponent(decodeURIComponent(segment));
  return expand(await StoryPage({ params: Promise.resolve({ slug }) }), h.hooks);
}

const anchors = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'a');
const within = (node: Node) => nodes(node.props.children as ReactNode);
const ofType = (tree: ReactNode, type: string) => nodes(tree).filter((node) => node.type === type);

/** The one card (the <li>) that holds `inner`. */
function cardOf(tree: ReactNode, inner: Node): Node {
  const cards = ofType(tree, 'li').filter((card) => within(card).includes(inner));
  expect(cards).toHaveLength(1);
  return cards[0];
}

/** The one story heading whose whole text is `title`. */
function headingOf(tree: ReactNode, title: string): Node {
  const headings = ofType(tree, 'h4').filter((heading) => text(heading) === title);
  expect(headings).toHaveLength(1);
  return headings[0];
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  request.locale = 'en-US';
  request.families = 0;
  request.rpcs = [];
  db = createInMemorySupabase();
  h.db = db;
  logged.mockReset().mockImplementation(() => {});
});
afterEach(() => { logged.mockReset(); });

describe('the family story link in the social proof band', () => {
  it('CONTROL-C266BB00E829 each published story title is a link to its own story page, and following it opens that story', async () => {
    db.seed('case_studies', [OLDER, NEWER]);
    const tree = await band();
    // Reachable: the stories sit under their own heading in the band.
    expect(ofType(tree, 'h3').map(text)).toEqual(['Family stories']);

    // One link per story and no other link in the band, newest story first.
    const links = anchors(tree);
    expect(links).toHaveLength(2);
    const newer = byName(tree, NEWER.title, 'a');
    const older = byName(tree, OLDER.title, 'a');
    expect(links[0]).toBe(newer);
    expect(links[1]).toBe(older);
    expect(allByName(tree, NEWER.title)).toHaveLength(1);
    expect(allByName(tree, OLDER.title)).toHaveLength(1);

    // Each leads to its own address, on a route that exists.
    expect(newer.props.href).toBe('/customers/morning-scramble');
    expect(older.props.href).toBe('/customers/the-fixture-family');
    expect(existsSync('app/(marketing)/customers/[slug]/page.tsx')).toBe(true);

    // The link is the story's heading, a plain same-tab text link a keyboard
    // user can see focus on, and it holds no second control.
    expect(within(headingOf(tree, NEWER.title))).toEqual([newer]);
    expect(within(headingOf(tree, OLDER.title))).toEqual([older]);
    expect(String(newer.props.className)).toContain('underline');
    expect(String(newer.props.className)).toContain('focus-ring');
    expect(newer.props.target).toBeUndefined();
    expect(within(newer)).toHaveLength(0);
    expect(ofType(tree, 'button')).toHaveLength(0);

    // The card around each link describes the same story the link names.
    const newerCard = text(cardOf(tree, newer));
    expect(newerCard).toContain(NEWER.customer_name);
    expect(newerCard).toContain(NEWER.summary);
    expect(newerCard).toContain(NEWER.result_metric);
    expect(newerCard).not.toContain(OLDER.summary);
    const olderCard = text(cardOf(tree, older));
    expect(olderCard).toContain(OLDER.customer_name);
    expect(olderCard).toContain(OLDER.summary);
    expect(olderCard).toContain(OLDER.result_metric);
    expect(olderCard).not.toContain(NEWER.summary);

    // Following each link opens that story's page, and the two differ.
    const newerPage = await open(String(newer.props.href));
    expect(ofType(newerPage, 'h1').map(text)).toEqual([text(newer)]);
    expect(text(newerPage)).toContain(NEWER.body);
    expect(text(newerPage)).not.toContain(OLDER.body);
    const olderPage = await open(String(older.props.href));
    expect(ofType(olderPage, 'h1').map(text)).toEqual([text(older)]);
    expect(text(olderPage)).toContain(OLDER.body);
    expect(text(olderPage)).not.toContain(NEWER.body);
    expect(logged).not.toHaveBeenCalled();
  });

  it('CONTROL-C266BB00E829 a story slug with spaces and punctuation is linked as one encoded path segment', async () => {
    const slug = 'smith & sons/été 2026?';
    db.seed('case_studies', [{ ...NEWER, slug }]);
    const tree = await band();
    const link = byName(tree, NEWER.title, 'a');
    expect(link.props.href).toBe('/customers/smith%20%26%20sons%2F%C3%A9t%C3%A9%202026%3F');
    // A browser reads it as /customers/<one segment>, with no query and no
    // deeper path, and the segment is the stored slug.
    const url = new URL(String(link.props.href), 'https://www.bubaly.com');
    const segments = url.pathname.split('/');
    expect(segments).toHaveLength(3);
    expect(segments[1]).toBe('customers');
    expect(decodeURIComponent(segments[2])).toBe(slug);
    expect(url.search).toBe('');
    expect(url.hash).toBe('');
  });

  it.each(['.', '..', '   '])('CONTROL-C266BB00E829 a story whose slug is %j, which is no page address, shows its title as plain text with no link', async (slug) => {
    const unlinkable = { ...NEWER, slug };
    db.seed('case_studies', [OLDER, unlinkable]);
    const tree = await band();
    // The story is still told: its heading and its card are on the page.
    const heading = headingOf(tree, unlinkable.title);
    expect(text(cardOf(tree, heading))).toContain(unlinkable.summary);
    // Its title is not a link, and nothing in the band points at the bad address.
    expect(within(heading)).toHaveLength(0);
    expect(allByName(tree, unlinkable.title)).toHaveLength(0);
    // The story beside it keeps its own link.
    const links = anchors(tree);
    expect(links).toHaveLength(1);
    expect(links[0]).toBe(byName(tree, OLDER.title, 'a'));
    expect(links[0].props.href).toBe('/customers/the-fixture-family');
  });

  it('CONTROL-C266BB00E829 an unpublished draft and a seeded placeholder get no card and no link, and their addresses answer not found', async () => {
    const draft = { ...NEWER, id: 'story-draft', title: 'A draft nobody approved', slug: 'private-draft', is_published: false };
    const seeded = { ...NEWER, id: 'story-seeded', title: 'Seed Case Studies #450', slug: 'seed-case_studies-450' };
    db.seed('case_studies', [OLDER, draft, seeded]);
    const tree = await band();
    const links = anchors(tree);
    expect(links).toHaveLength(1);
    expect(links[0]).toBe(byName(tree, OLDER.title, 'a'));
    expect(ofType(tree, 'h4').map(text)).toEqual([OLDER.title]);
    expect(text(tree)).not.toContain(draft.title);
    expect(text(tree)).not.toContain(seeded.title);
    // Typing either address by hand reaches no story.
    await expect(open('/customers/private-draft')).rejects.toThrow('NEXT_NOT_FOUND');
    await expect(open('/customers/seed-case_studies-450')).rejects.toThrow('NEXT_NOT_FOUND');
    // The published one beside them still opens.
    expect(ofType(await open(String(links[0].props.href)), 'h1').map(text)).toEqual([OLDER.title]);
  });

  it('CONTROL-C266BB00E829 a visitor reading German gets the band in German, with each story link still named by its stored title', async () => {
    request.locale = 'de-DE';
    db.seed('case_studies', [OLDER, NEWER]);
    db.seed('testimonials', [QUOTE]);
    const tree = await band();
    expect(ofType(tree, 'h2').map(text)).toEqual(['Was Familien sagen']);
    expect(ofType(tree, 'h3').map(text)).toEqual(['Familiengeschichten']);
    expect(text(tree)).toContain('Mit Erlaubnis geteilt');
    expect(text(tree)).not.toContain('Family stories');
    const links = anchors(tree);
    expect(links).toHaveLength(2);
    expect(byName(tree, NEWER.title, 'a').props.href).toBe('/customers/morning-scramble');
    expect(byName(tree, OLDER.title, 'a').props.href).toBe('/customers/the-fixture-family');
  });
});

describe('what the social proof band shows around the story links', () => {
  it('renders nothing at all, and so no link, when nothing is published', async () => {
    expect(await SocialProofBand()).toBeNull();
    db.seed('case_studies', [{ ...NEWER, is_published: false }]);
    db.seed('testimonials', [{ ...QUOTE, is_published: false }]);
    expect(await SocialProofBand()).toBeNull();
    // Nothing to show means the family count is not even asked for.
    expect(request.rpcs).toEqual([]);
    expect(logged).not.toHaveBeenCalled();
  });

  it('a stories read that fails leaves the quotes up with no stories section and no link, and is logged', async () => {
    db.seed('case_studies', [NEWER]);
    db.seed('testimonials', [QUOTE]);
    h.db = withFaults(db, (table) => (table === 'case_studies' ? { message: 'connection reset' } : null));
    const tree = await band();
    expect(text(tree)).toContain(QUOTE.quote);
    expect(ofType(tree, 'h3')).toHaveLength(0);
    expect(anchors(tree)).toHaveLength(0);
    expect(text(tree)).not.toContain(NEWER.title);
    expect(logged).toHaveBeenCalledTimes(1);
    expect(logged.mock.calls[0][0]).toBe('[marketing-reputation] case studies read failed');
  });

  it('a published quote shows its words, who said it, its stars and that it was shared with permission', async () => {
    const unrated = { ...QUOTE, id: 'quote-unrated', author_name: 'Fixture Carer', author_role: null, company: null, quote: 'Chores stopped being an argument.', rating: null, sort_order: 2 };
    db.seed('testimonials', [unrated, QUOTE, { ...QUOTE, id: 'quote-hidden', quote: 'Never approved for the site.', is_published: false }]);
    const tree = await band();
    // A phone scrolls the row sideways, so a keyboard can reach it, by name.
    const list = byName(tree, 'What families say', 'ul');
    expect(list.props.tabIndex).toBe(0);
    const cards = ofType(list, 'li');
    expect(cards).toHaveLength(2);
    expect(text(tree)).not.toContain('Never approved for the site.');

    // In the admin's order: the rated quote (sort 1) before the unrated one.
    const [rated, plain] = cards;
    expect(ofType(rated, 'blockquote').map(text)).toEqual([QUOTE.quote]);
    expect(ofType(rated, 'figcaption').map(text)).toEqual(['Synthetic Parent, Parent of two · Example Co']);
    const stars = byName(rated, '4 out of 5 stars', 'span');
    expect(stars.props.role).toBe('img');
    const filled = within(stars).map((star) => String(star.props.className).includes('fill-amber-400'));
    expect(filled).toEqual([true, true, true, true, false]);
    expect(text(rated)).toContain('Shared with permission');

    // No rating means no stars, not one star; no role or company, no stray comma.
    expect(ofType(plain, 'blockquote').map(text)).toEqual([unrated.quote]);
    expect(ofType(plain, 'figcaption').map(text)).toEqual(['Fixture Carer']);
    expect(within(plain).filter((node) => node.props.role === 'img')).toHaveLength(0);
    expect(text(plain)).toContain('Shared with permission');
    // Quotes alone: no stories section and no link.
    expect(ofType(tree, 'h3')).toHaveLength(0);
    expect(anchors(tree)).toHaveLength(0);
  });

  it('only a story an admin verified carries the Verified outcome badge', async () => {
    db.seed('case_studies', [OLDER, { ...NEWER, verified_at: '2026-10-01T09:00:00.000Z' }]);
    const tree = await band();
    const verified = cardOf(tree, byName(tree, NEWER.title, 'a'));
    const unverified = cardOf(tree, byName(tree, OLDER.title, 'a'));
    expect(text(verified)).toContain('Verified outcome');
    expect(text(unverified)).not.toContain('Verified outcome');
    // The result is the family's own account, and labelled as that either way.
    expect(text(verified)).toContain('Result · In the family\'s own words');
    expect(text(unverified)).toContain('Result · In the family\'s own words');
  });

  it('the registered-families line shows the real count from public_stats and is hidden at zero', async () => {
    db.seed('testimonials', [QUOTE]);
    request.families = 40;
    const some = await band();
    expect(ofType(some, 'p').map(text)).toContain('40 registered families');
    expect(request.rpcs).toEqual(['public_stats']);

    request.families = 0;
    const none = await band();
    expect(text(none)).not.toContain('registered families');
    // Hidden, not swapped for a slogan under real quotes.
    expect(text(none)).not.toContain('Built for modern family life');
    // The invitation to refer a family closes the band either way.
    expect(text(none)).toContain('Know a family who\'d love this?');
    expect(text(some)).toContain('Every family gets a referral link inside Bubaly.');
  });

  // German writes 12.000 where English writes 12,000, so a count grouped the
  // English way reads to a German visitor as twelve, not twelve thousand
  // (lib/marketing/format.ts). The pricing page and the Handled band already
  // print this same line grouped for the reader; the band passed no locale.
  it('the registered-families line groups a large count the way the visitor\'s language writes it', async () => {
    db.seed('testimonials', [QUOTE]);
    request.families = 12345;
    const english = await band();
    expect(ofType(english, 'p').map(text)).toContain('12,000+ registered families');

    request.locale = 'de-DE';
    const german = await band();
    expect(ofType(german, 'p').map(text)).toContain('12.000+ registrierte Familien');
    expect(text(german)).not.toContain('12,000');

    // French groups with a narrow no-break space.
    request.locale = 'fr-FR';
    const french = await band();
    expect(ofType(french, 'p').map(text)).toContain('12\u202f000+ familles inscrites');
    expect(text(french)).not.toContain('12,000');
  });
});
