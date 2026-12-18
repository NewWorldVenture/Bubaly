// components/marketing/reference-showcases.tsx — the public /features and
// /how-it-works pages. Their only controls are links: "Start your free trial"
// (PrimaryButton, to /signup), "See how it works" / "See It in Action"
// (OutlineButton, to /how-it-works or the in-page #steps section) and
// "Learn more about security" (to /security). A link's effect is where it
// goes, so each `it` locates the real rendered anchor by its accessible name,
// asserts its href, and asserts that the destination exists: an app route with
// a page, or the element the fragment names on the same rendered page.
//
// The real page components, async sections resolved by
// tests/helpers/render-server-page.tsx and the sync ones expanded by
// tests/helpers/module-harness.tsx. Mocked: the translation loader (real
// English catalogue), the public stats read, and next/link (a plain <a>).
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { createElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { allByName, byName, expand, nodes, text, type Node } from './helpers/module-harness';
import { createHookSlots } from './helpers/hook-slots';
import { resolveServerChildren } from './helpers/render-server-page';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/i18n/server', async () => {
  const { SOURCE_MESSAGES } = await import('@/lib/i18n/messages');
  const { translate } = await import('@/lib/i18n/translate');
  return {
    getTranslations: async () => (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params),
  };
});
vi.mock('@/lib/marketing/stats', () => ({ getPublicStats: async () => ({ families: 0, members: 0, tasksCompleted: 0, handledCompleted: 0, handled30d: 0, familiesWithRuns: 0 }) }));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));

const { FeaturesReferencePage, HowItWorksReferencePage } = await import('@/components/marketing/reference-showcases');

async function page(component: () => Promise<ReactNode>): Promise<ReactNode> {
  const resolved = await resolveServerChildren(createElement(component));
  return expand(resolved, createHookSlots());
}

const links = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'a');

/** The page file a link's href opens, in whichever route group serves it. */
function routeExists(href: string): boolean {
  const segment = href.replace(/^\//, '');
  return ['(marketing)', '(auth)', '(app)', '']
    .some((group) => existsSync(resolve(process.cwd(), 'app', group, segment, 'page.tsx')));
}

/** A visitor following the link lands on what it names. */
function follows(tree: ReactNode, link: Node): string {
  const href = link.props.href as string;
  if (href.startsWith('#')) {
    const target = nodes(tree).filter((node) => node.props.id === href.slice(1));
    expect(target, `the ${href} target`).toHaveLength(1);
  } else {
    expect(routeExists(href), `${href} has a page`).toBe(true);
  }
  return href;
}

let features: ReactNode;
let howItWorks: ReactNode;
beforeEach(async () => {
  features = await page(FeaturesReferencePage);
  howItWorks = await page(HowItWorksReferencePage);
});

describe('the features page', () => {
  it('renders the page with exactly two calls to action in its closing band', () => {
    expect(text(features)).toContain('One plan. Every part of family life.');
    expect(links(features)).toHaveLength(2);
  });

  it('CONTROL-26740B42DAD1 CONTROL-9BC6BF7398C0 the Start your free trial button is one named link that opens sign-up', () => {
    const trial = byName(features, 'Start your free trial', 'a');
    expect(allByName(features, 'Start your free trial', 'a')).toHaveLength(1);
    expect(trial.props.href).toBe('/signup');
    expect(follows(features, trial)).toBe('/signup');
    // A link, not a button inside a link.
    expect(nodes(trial.props.children as ReactNode).some((node) => node.type === 'button')).toBe(false);
  });

  it('CONTROL-EE270D61A3C9 CONTROL-46ECF8C3FC5F the See how it works button is one named link that opens the how-it-works page', () => {
    const how = byName(features, 'See how it works', 'a');
    expect(allByName(features, 'See how it works', 'a')).toHaveLength(1);
    expect(how.props.href).toBe('/how-it-works');
    expect(follows(features, how)).toBe('/how-it-works');
    expect(links(features)[1]).toBe(how);
  });
});

describe('the how-it-works page', () => {
  it('CONTROL-057405F715D2 the hero Start your free trial button opens sign-up, its arrow adding nothing to the name', () => {
    const trial = byName(howItWorks, 'Start your free trial', 'a');
    expect(allByName(howItWorks, 'Start your free trial', 'a')).toHaveLength(1);
    expect(text(trial).trim()).toBe('Start your free trial');
    expect(trial.props.href).toBe('/signup');
    expect(follows(howItWorks, trial)).toBe('/signup');
  });

  it('CONTROL-168DCBBEC4E4 the See It in Action button jumps to the five steps on the same page', () => {
    const action = byName(howItWorks, 'See It in Action', 'a');
    expect(allByName(howItWorks, 'See It in Action', 'a')).toHaveLength(1);
    expect(action.props.href).toBe('#steps');
    expect(follows(howItWorks, action)).toBe('#steps');
    const steps = nodes(howItWorks).find((node) => node.props.id === 'steps') as Node;
    expect(text(steps)).toContain('It works in 5 simple steps');
  });

  it('CONTROL-BE65868BA328 the Learn more about security link opens the security page', () => {
    const security = byName(howItWorks, 'Learn more about security', 'a');
    expect(allByName(howItWorks, 'Learn more about security', 'a')).toHaveLength(1);
    expect(security.props.href).toBe('/security');
    expect(follows(howItWorks, security)).toBe('/security');
    expect(links(howItWorks).map((link) => link.props.href)).toEqual(['/signup', '#steps', '/security']);
  });
});
