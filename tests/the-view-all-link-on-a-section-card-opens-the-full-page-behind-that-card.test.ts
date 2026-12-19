// components/family/view-all-link.tsx — the "View all" link in the header of a
// SectionCard (components/family/shell.tsx), the card every module dashboard is
// built from. A card that summarises a longer list names the page that holds
// the whole of it (`viewAllHref`), and this link is how a member gets there.
//
// It has one control, the link itself. It writes nothing and takes no role or
// plan: whoever can read the card can follow it, and the page it opens does
// its own gating. A link has no handler to call, so "following" it here is what
// the browser does with its href: resolve it against the page it is on.
//
// The REAL ViewAllLink, alone and inside the REAL SectionCard, rendered with
// tests/helpers/module-harness.tsx. Only boundaries are replaced: next/link
// (the router's anchor) and the locale provider, which here is production's
// `translate` over the strings the surface ships: the real catalogue of the
// language the test sets, with no English to fall back on. The link's look is
// read from the CSS the repo's own Tailwind config emits for its class string.
import { existsSync, readFileSync } from 'node:fs';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ArrowRight } from 'lucide-react';
import postcss from 'postcss';
import tailwindcss from 'tailwindcss';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LOCALES, type LocaleCode } from '@/lib/i18n/locales';
import { getMessages, getRawMessages } from '@/lib/i18n/messages';
import { ROOT_CHROME_SCOPE, scopeMessages } from '@/lib/i18n/scopes';
import tailwindConfig from '../tailwind.config';
import { contrast, GROUNDS, over, THEMES, tokensOf } from './helpers/faded-text';
import { sourceFiles } from './helpers/hover-reveals';
import { allByName, byName, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import { at } from './helpers/source-order';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

/** The strings the surface's provider put in the browser. */
const env = vi.hoisted(() => ({ messages: {} as Record<string, string> }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
// The provider's own lookup: `translate` over what was shipped. A key the
// surface did not ship renders as the key.
vi.mock('@/components/i18n/locale-provider', async () => {
  const { translate } = await import('@/lib/i18n/translate');
  return { useTranslations: () => (key: string, params?: Record<string, string | number>) => translate(env.messages, key, params) };
});
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));

const { ViewAllLink } = await import('@/components/family/view-all-link');
const { SectionCard } = await import('@/components/family/shell');

const KEY = 'shell.viewAll';

/** Put in the browser what a surface's provider ships for a language. */
function ship(locale: LocaleCode, namespaces: readonly string[] | 'all'): void {
  const all = getMessages(locale);
  env.messages = namespaces === 'all' ? all : scopeMessages(all, namespaces);
}

function one<T>(found: T[], what: string): T {
  expect(found, what).toHaveLength(1);
  return found[0];
}

const anchors = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'a');
/** The link on its own, as a first mount. */
function alone(href: string): { tree: ReactNode; link: Node } {
  resetHookSlots(h.hooks);
  const tree = render(h.hooks, createElement(ViewAllLink, { href }));
  return { tree, link: one(anchors(tree), 'the one link the component renders') };
}
/** What the link holds, in order: its words, then its arrow. */
const parts = (link: Node) => [link.props.children].flat() as ReactNode[];
/** The words a reader sees on the link: its own text, without the arrow. */
const words = (link: Node) => parts(link).filter((part) => typeof part === 'string').join('').trim();

// children go in createElement's third argument, as JSX would pass them.
type CardProps = Omit<Parameters<typeof SectionCard>[0], 'children'> & { children?: ReactNode };
const Card = SectionCard as (props: CardProps) => ReturnType<typeof SectionCard>;
/** A section card as a module page writes one: a title, a body, and whatever else it was given. */
function card(props: Omit<CardProps, 'children'>): ReactNode {
  resetHookSlots(h.hooks);
  const body = createElement('ul', null, createElement('li', null, createElement('a', { href: '/dashboard/chores/feed-the-cat' }, 'Feed the cat')));
  return render(h.hooks, createElement(Card, props, body));
}

/** Where the browser goes on following a link from the page it is on. */
const follow = (link: Node, from: string) => new URL(String(link.props.href), `https://www.bubaly.com${from}`);
/** The route a page file serves, and the page file that serves a route, inside the signed-in app. */
const routeOf = (file: string) => file.replace(/^app\/\(app\)/, '').replace(/\/page\.tsx$/, '');
const pageOf = (route: string) => `app/(app)${route}/page.tsx`;

// Every card that shows the link, by the page it is on, with where each of its
// View all links goes, top to bottom.
const DESTINATIONS: Record<string, string[]> = {
  'app/(app)/dashboard/autonomous-family-management/page.tsx': ['/dashboard/family-automation'],
  'app/(app)/dashboard/family-cfo/page.tsx': ['/dashboard/money-timeline', '/dashboard/billing', '/dashboard/billing', '/dashboard/billing'],
  'app/(app)/dashboard/family-coo/page.tsx': ['/dashboard/chores', '/dashboard/calendar', '/dashboard/grocery'],
  'app/(app)/dashboard/family-digital-twin/page.tsx': ['/dashboard/goals'],
  'app/(app)/dashboard/family-health/page.tsx': ['/dashboard/medical', '/dashboard/medical'],
  'app/(app)/dashboard/family-operations/page.tsx': ['/dashboard/family-stress', '/dashboard/autonomous-family-management'],
  'app/(app)/dashboard/family-school/page.tsx': ['/dashboard/school', '/dashboard/school', '/dashboard/school'],
  'app/(app)/dashboard/family-sports/page.tsx': ['/dashboard/sports', '/dashboard/sports', '/dashboard/sports'],
};

// The link's words in every language the app offers. en-GB, es-MX, es-US and
// fr-CA are overlays that inherit them (lib/i18n/messages.ts FALLBACK_CHAIN).
const NAMES: Record<LocaleCode, string> = {
  'en-US': 'View all',
  'en-GB': 'View all',
  'de-DE': 'Alle ansehen',
  'es-ES': 'Ver todo',
  'es-MX': 'Ver todo',
  'es-US': 'Ver todo',
  'fr-FR': 'Tout voir',
  'fr-CA': 'Tout voir',
  'it-IT': 'Vedi tutto',
  'nl-NL': 'Alles bekijken',
  'pt-PT': 'Ver tudo',
};
/** The seven catalogues that carry their own translation rather than inherit one. */
const OWN_TRANSLATION: LocaleCode[] = ['en-US', 'de-DE', 'es-ES', 'fr-FR', 'it-IT', 'nl-NL', 'pt-PT'];

// ── the link's look, from the repo's own Tailwind build ───────────────────────

const cssName = (cls: string) => `.${cls.replace(/[^\w-]/g, '\\$&')}`;

/** What the repo's Tailwind config paints for a class string: one flat rule per class. */
async function styleOf(className: string): Promise<Record<string, string>> {
  const classes = className.split(/\s+/);
  const built = await postcss([tailwindcss({ ...tailwindConfig, content: [{ raw: `<a class="${className}"></a>`, extension: 'html' }] })])
    .process('@tailwind utilities;', { from: undefined });
  // Nothing here sits behind a breakpoint, a theme or a state.
  expect(built.root.nodes.map((node) => node.type)).not.toContain('atrule');
  const selectors: string[] = [];
  const style: Record<string, string> = {};
  built.root.walkRules((rule) => {
    selectors.push(rule.selector);
    rule.walkDecls((declaration) => { style[declaration.prop] = declaration.value; });
  });
  // Every class is a utility Tailwind knows: one rule each, none ignored.
  expect(selectors.sort()).toEqual(classes.map(cssName).sort());
  return style;
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  env.messages = {};
});

describe('the View all link on a section card', () => {
  it('CONTROL-BBAB5BCF7B11 View all is one plain link to the page it was handed, named by its own words, with nothing that could cancel the visit', () => {
    ship('en-US', 'all');
    const { tree, link } = alone('/dashboard/grocery');
    // The component renders the link and nothing around it.
    expect(nodes(tree)[0]).toBe(link);
    expect(byName(tree, /^View all\b/, 'a')).toBe(link);
    expect(words(link)).toBe('View all');

    // Followed from the page its card is on, it lands on the page it was handed, and that page exists.
    expect(link.props.href).toBe('/dashboard/grocery');
    const landed = follow(link, '/dashboard/family-coo?week=2');
    expect(landed.href).toBe('https://www.bubaly.com/dashboard/grocery');
    expect(existsSync(pageOf(landed.pathname))).toBe(true);

    // A different page, with a query and a fragment: carried whole, not rebuilt or defaulted.
    const other = alone('/dashboard/school?tab=grades#recent').link;
    expect(other.props.href).toBe('/dashboard/school?tab=grades#recent');
    const there = follow(other, '/dashboard/family-school');
    expect([there.pathname, there.search, there.hash]).toEqual(['/dashboard/school', '?tab=grades', '#recent']);
    expect(existsSync(pageOf(there.pathname))).toBe(true);
    expect(words(other)).toBe('View all');

    // The browser does the visit: nothing here can swallow the click or the key,
    // open it elsewhere, or take it out of the tab order or away from a screen reader.
    expect(link.props.onClick).toBeUndefined();
    expect(link.props.onKeyDown).toBeUndefined();
    expect(link.props.target).toBeUndefined();
    expect(link.props.download).toBeUndefined();
    expect(link.props.tabIndex).toBeUndefined();
    expect(link.props.role).toBeUndefined();
    expect(link.props['aria-hidden']).toBeUndefined();
    expect(link.props['aria-disabled']).toBeUndefined();

    // The arrow is decoration at the end of the words: no text and no handler
    // of its own, and nothing else inside the link takes a click or a tab stop.
    const arrow = one(nodes(tree).filter((node) => node.type === ArrowRight), 'the arrow');
    expect(parts(link)[0]).toBe('View all');
    expect(parts(link)[parts(link).length - 1]).toBe(arrow);
    expect(nodes(link)).toContain(arrow);
    expect(text(arrow)).toBe('');
    expect(arrow.props.onClick).toBeUndefined();
    expect(nodes(link).filter((node) => node.type === 'a' || node.type === 'button')).toEqual([link]);
  });

  it('CONTROL-BBAB5BCF7B11 on a section card View all follows the title and the card’s own action in its header, and a card that names no page has no such link', () => {
    ship('en-US', 'all');
    const add = createElement('button', { type: 'button', 'aria-label': 'Add chore' });
    const tree = card({ title: 'Task assignments', description: 'Who is doing what', action: add, viewAllHref: '/dashboard/chores' });
    const all = nodes(tree);

    const link = byName(tree, /^View all\b/, 'a');
    expect(allByName(tree, /^View all\b/)).toEqual([link]);
    expect(words(link)).toBe('View all');
    expect(link.props.href).toBe('/dashboard/chores');
    expect(follow(link, '/dashboard/family-coo').pathname).toBe('/dashboard/chores');
    expect(existsSync(pageOf('/dashboard/chores'))).toBe(true);

    // It is in the card's header: after the title and the card's own action,
    // before anything in the body, so that is the order it is read and tabbed in.
    const section = one(all.filter((node) => node.type === 'section'), 'the card');
    const heading = one(all.filter((node) => node.type === 'h2'), 'the card title');
    expect(text(heading)).toBe('Task assignments');
    const action = byName(tree, 'Add chore', 'button');
    const bodyLink = byName(tree, 'Feed the cat', 'a');
    expect(at(all, heading)).toBeLessThan(at(all, action));
    expect(at(all, action)).toBeLessThan(at(all, link));
    expect(at(all, link)).toBeLessThan(at(all, bodyLink));
    // The header row holds the title, the action and the link, and not the body.
    const header = one(nodes(section).filter((node) => node.type === 'div' && nodes(node).includes(heading) && nodes(node).includes(link)), 'the header row');
    expect(nodes(header)).toContain(action);
    expect(nodes(header)).not.toContain(bodyLink);
    // The link and the action sit together on the right, which never shrinks under a long title.
    const right = one(nodes(header).filter((node) => node.type === 'div' && [node.props.children].flat().includes(link)), 'the right-hand group');
    expect([right.props.children].flat()).toEqual([action, link]);
    expect(String(right.props.className).split(/\s+/)).toContain('shrink-0');

    // A card that names no page: the same card, and the only link left is the body's own.
    const bare = card({ title: 'Task assignments', description: 'Who is doing what', action: add });
    expect(allByName(bare, /^View all\b/)).toHaveLength(0);
    expect(anchors(bare).map((node) => node.props.href)).toEqual(['/dashboard/chores/feed-the-cat']);
    expect(text(bare)).not.toContain('View all');
    expect(byName(bare, 'Add chore', 'button').props.type).toBe('button');
  });

  it('CONTROL-BBAB5BCF7B11 every card that shows View all sends it to a page of the signed-in app that exists and is not the page the card is on', () => {
    // What the source hands the link, card by card. Only a quoted path crosses
    // from the server page to this client link: no card computes one, and no
    // card passes the prop any other way.
    const callers = [...sourceFiles('app'), ...sourceFiles('components')]
      .filter((file) => file !== 'components/family/shell.tsx')
      .map((file) => {
        const source = readFileSync(file, 'utf8');
        return {
          file,
          mentions: source.split('viewAllHref').length - 1,
          quoted: [...source.matchAll(/viewAllHref="([^"]*)"/g)].map((match) => match[1]),
        };
      })
      .filter((caller) => caller.mentions > 0);
    expect(Object.fromEntries(callers.map((caller) => [caller.file, caller.quoted]))).toEqual(DESTINATIONS);
    expect(callers.filter((caller) => caller.quoted.length !== caller.mentions).map((caller) => caller.file)).toEqual([]);
    expect(callers.reduce((sum, caller) => sum + caller.mentions, 0)).toBe(19);
    expect(Object.values(DESTINATIONS).flat()).toHaveLength(19);

    ship('en-US', 'all');
    const visited: string[] = [];
    for (const [file, hrefs] of Object.entries(DESTINATIONS)) {
      const from = routeOf(file);
      // The card's own page is a page of the signed-in app, which ships the whole catalogue.
      expect(file.startsWith('app/(app)/dashboard/'), file).toBe(true);
      expect(existsSync(file), file).toBe(true);
      expect(pageOf(from)).toBe(file);
      for (const href of hrefs) {
        const link = byName(card({ title: `A card on ${from}`, viewAllHref: href }), /^View all\b/, 'a');
        const landed = follow(link, from);
        // A page of the same site, by its plain path.
        expect(landed.origin, `${from} → ${href}`).toBe('https://www.bubaly.com');
        expect(`${landed.pathname}${landed.search}${landed.hash}`, `${from} → ${href}`).toBe(href);
        // The page is there, and it is somewhere else: a View all that reloads its own page shows nothing more.
        expect(existsSync(pageOf(landed.pathname)), `${from} → ${href} has a page`).toBe(true);
        expect(landed.pathname, `${from} → ${href}`).not.toBe(from);
        visited.push(`${from} → ${landed.pathname}`);
      }
    }
    expect(visited).toHaveLength(19);
    // Two cards of one page may share a destination, but the fixture has real variety: twelve pages.
    expect(new Set(Object.values(DESTINATIONS).flat()).size).toBe(12);
  });

  it('CONTROL-BBAB5BCF7B11 View all is worded in the reader’s language, in all eleven the app offers', () => {
    expect(LOCALES.map((locale) => locale.code).sort()).toEqual(Object.keys(NAMES).sort());
    expect(Object.keys(NAMES)).toHaveLength(11);
    for (const code of Object.keys(NAMES) as LocaleCode[]) {
      // The signed-in app ships the whole catalogue of the reader's language.
      ship(code, 'all');
      const { link } = alone('/dashboard/chores');
      expect(words(link), code).toBe(NAMES[code]);
      expect(text(link).trim(), code).not.toBe(KEY);
      expect(link.props.href, code).toBe('/dashboard/chores');
    }
    // Seven catalogues word it themselves, and six of those are not the English.
    expect(OWN_TRANSLATION).toHaveLength(7);
    for (const code of OWN_TRANSLATION) expect(getRawMessages(code)[KEY], code).toBe(NAMES[code]);
    expect(new Set(OWN_TRANSLATION.map((code) => NAMES[code])).size).toBe(7);

    // The words come from what the surface shipped: a surface that shipped only
    // the root chrome would hand the reader the key, and this test would see it.
    ship('en-US', ROOT_CHROME_SCOPE);
    expect(words(alone('/dashboard/chores').link)).toBe(KEY);
    // The signed-in app, where every card with the link lives, ships everything.
    expect(readFileSync('app/(app)/layout.tsx', 'utf8')).toContain('<ScopedLocaleProvider namespaces="all">');
    expect(Object.keys(DESTINATIONS).every((file) => file.startsWith('app/(app)/'))).toBe(true);

    // On a real card, a French reader's link is French and goes to the same page.
    ship('fr-FR', 'all');
    const tree = card({ title: 'Répartition des tâches', viewAllHref: '/dashboard/chores' });
    const french = one(anchors(tree).filter((node) => node.props.href === '/dashboard/chores'), 'the card’s View all');
    expect(words(french)).toBe('Tout voir');
    expect(text(tree)).not.toContain('View all');
  });

  it('CONTROL-BBAB5BCF7B11 the link’s words and arrow read on the card in the light theme and the dark, and it keeps the browser’s focus outline', async () => {
    ship('en-US', 'all');
    const tree = card({ title: 'Task assignments', viewAllHref: '/dashboard/chores' });
    const link = byName(tree, /^View all\b/, 'a');
    const classes = String(link.props.className).split(/\s+/);

    // Small, semi-bold, in the brand's text colour, with the arrow centred beside the words.
    const style = await styleOf(classes.join(' '));
    expect(style).toMatchObject({
      display: 'inline-flex', 'align-items': 'center', gap: '0.25rem',
      'font-size': '0.75rem', 'font-weight': '600',
    });
    expect(style.color).toContain('var(--brand-text)');
    // Nothing on it removes or replaces the outline the browser draws on keyboard focus.
    expect(classes.filter((cls) => /outline|ring/.test(cls))).toEqual([]);
    expect(style.outline).toBeUndefined();

    // The arrow is drawn in the link's own colour, at the height of its letters.
    const arrow = one(nodes(link).filter((node) => node.type === ArrowRight), 'the arrow');
    const drawn = renderToStaticMarkup(createElement(ArrowRight, { className: String(arrow.props.className) }));
    expect(drawn.startsWith('<svg ')).toBe(true);
    expect(drawn).toContain('stroke="currentColor"');
    expect(drawn).not.toContain('<title');
    expect(await styleOf(String(arrow.props.className))).toEqual({ height: '0.75rem', width: '0.75rem' });

    // The card it sits on is the surface colour at 40% over whatever is behind
    // it, and the words clear 4.5:1 there in both themes (WCAG 1.4.3).
    const section = one(nodes(tree).filter((node) => node.type === 'section'), 'the card');
    expect(String(section.props.className).split(/\s+/)).toContain('bg-surface/40');
    expect(THEMES.map(([name]) => name)).toEqual(['light', 'dark']);
    expect([...GROUNDS]).toEqual(['bg', 'surface', 'elevated']);
    const measured: number[] = [];
    for (const [name, selector] of THEMES) {
      const tokens = tokensOf(selector);
      for (const ground of GROUNDS) {
        const fill = over(tokens.surface, 0.4, tokens[ground]);
        const ratio = contrast(tokens['brand-text'], fill);
        expect(ratio, `${name} theme, card over ${ground}`).toBeGreaterThanOrEqual(4.5);
        measured.push(ratio);
      }
    }
    expect(measured).toHaveLength(6);
  });
});
