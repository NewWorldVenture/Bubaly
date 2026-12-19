// components/dashboard/home-outcome-card.tsx — the outcome-first block on the
// AI home (mounted by components/dashboard/ai-home-dashboard.tsx). It is pure
// presentation: the dashboard owns every read and gate and hands it a built
// HomeBrief. Its two kinds of control are links:
//
//   * one link per next-best step (at most four, unfinished first), each to the
//     page where that step gets done;
//   * the "Plan meals" link in the dinner-ideas panel.
//
// Neither writes anything, so there is no role to refuse here. The real card is
// rendered with tests/helpers/module-harness.tsx and the real catalogue.
import { existsSync } from 'node:fs';
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { allByName, byName, nodes, render, text } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import type { HomeBrief } from '@/lib/home/home-brief';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));

const { HomeOutcomeCard } = await import('@/components/dashboard/home-outcome-card');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);

/** A busy, part-set-up week: three steps still to do, two done, two dinners. */
function brief(overrides: Partial<HomeBrief> = {}): HomeBrief {
  return {
    isSparse: false,
    headline: 'legacy headline',
    readinessPct: 40,
    weekCount: 4,
    conflictCount: 1,
    timeSavedMinutes: 25,
    steps: [
      { id: 'meals', label: 'legacy meals', detail: 'legacy', href: '/dashboard/meals', done: false,
        display: { version: 1, kind: 'meals', dinnerTitle: 'Lemon chicken' } },
      { id: 'grocery', label: 'legacy grocery', detail: 'legacy', href: '/dashboard/grocery', done: false,
        display: { version: 1, kind: 'grocery' } },
      { id: 'chores', label: 'legacy chores', detail: 'legacy', href: '/dashboard/chores', done: false,
        display: { version: 1, kind: 'chores' } },
      { id: 'calendar', label: 'legacy calendar', detail: 'legacy', href: '/dashboard/calendar', done: true,
        display: { version: 1, kind: 'calendar', eventCount: 4 } },
      { id: 'family', label: 'legacy family', detail: 'legacy', href: '/dashboard/family-access', done: true,
        display: { version: 1, kind: 'family' } },
    ],
    dinnerIdeas: [
      { title: 'Lemon chicken', cuisine: 'Mediterranean', effort: 'quick', prepMinutes: 20, description: null },
      { title: 'Veggie tacos', cuisine: 'Mexican', effort: 'standard', prepMinutes: 35, description: null },
    ],
    display: { version: 1, headline: 'conflicts' },
    ...overrides,
  };
}

function card(homeBrief: HomeBrief) {
  return render(h.hooks, createElement(HomeOutcomeCard, { homeBrief, locale: 'en-US', t }));
}

const links = (tree: ReturnType<typeof card>) => nodes(tree).filter((node) => node.type === 'a');
const pageFor = (href: string) => `app/(app)${href}/page.tsx`;

beforeEach(() => { resetHookSlots(h.hooks); });

describe('the home outcome card', () => {
  it('shows the week headline, the readiness percent and the planning time saved', () => {
    const tree = card(brief());
    const all = text(tree);
    expect(all).toContain('Your week');
    expect(all).toContain('You’re rolling — 4 events ahead, 1 clash to smooth out.');
    expect(all).not.toContain('legacy headline');
    expect(all).toContain('40%');
    expect(all).toContain('ready');
    expect(all).toContain('Estimated planning time this week: about 25 min.');
    const bar = nodes(tree).find((node) => (node.props.style as { width?: string } | undefined)?.width !== undefined);
    expect(bar?.props.style).toEqual({ width: '40%' });
  });

  it('CONTROL-F015EB03B92C each next-step link is named by its step and opens the page where that step gets done, unfinished first and at most four', () => {
    const tree = card(brief());
    const stepLinks = links(tree).filter((node) => node.props.href !== undefined && text(node) !== 'Plan meals');
    expect(stepLinks).toHaveLength(4);

    const expected = [
      { name: 'Plan this week’s dinnersStart with Lemon chicken.', href: '/dashboard/meals', done: false },
      { name: 'Start a grocery listJot what you’re out of — share it with everyone.', href: '/dashboard/grocery', done: false },
      { name: 'Set up choresShare the load with a simple routine.', href: '/dashboard/chores', done: false },
      { name: 'Fill in your week4 events on the calendar.', href: '/dashboard/calendar', done: true },
    ];
    expect(stepLinks.map((node) => text(node))).toEqual(expected.map((e) => e.name));
    expect(stepLinks.map((node) => node.props.href)).toEqual(expected.map((e) => e.href));

    // Each link is found by its accessible name and leads to a real route.
    const grocery = byName(tree, expected[1].name, 'a');
    expect(grocery).toBe(stepLinks[1]);
    expect(grocery.props.href).toBe('/dashboard/grocery');
    expect(stepLinks.every((node) => existsSync(pageFor(String(node.props.href))))).toBe(true);

    // The fifth step (a done one) is left out; no legacy English leaks through.
    expect(allByName(tree, /Invite your family/)).toHaveLength(0);
    expect(text(tree)).not.toContain('legacy');

    // A done step reads as done: struck through and without the "go" chevron.
    const doneLabel = nodes(stepLinks[3]).find((node) => node.type === 'p' && text(node) === 'Fill in your week');
    expect(String(doneLabel?.props.className)).toContain('line-through');
    expect(String(stepLinks[3].props.className)).toContain('bg-surface/20');
    const todoLabel = nodes(stepLinks[0]).find((node) => node.type === 'p' && text(node) === 'Plan this week’s dinners');
    expect(String(todoLabel?.props.className)).not.toContain('line-through');
    // An unfinished step carries one more icon (the chevron) than a done one.
    const icons = (node: (typeof stepLinks)[number]) => nodes(node).filter((n) => typeof n.type !== 'string').length;
    expect(icons(stepLinks[0])).toBe(2);
    expect(icons(stepLinks[3])).toBe(1);
  });

  it('CONTROL-2A143FFBBC88 the Plan meals link in the dinner panel opens the meal planner beside the listed dinners', () => {
    const tree = card(brief());
    const plan = byName(tree, 'Plan meals', 'a');
    expect(allByName(tree, 'Plan meals')).toHaveLength(1);
    expect(plan.props.href).toBe('/dashboard/meals');
    expect(existsSync(pageFor('/dashboard/meals'))).toBe(true);

    const all = text(tree);
    expect(all).toContain('Dinner ideas for this week');
    expect(all).toContain('Lemon chicken · Mediterranean');
    expect(all).toContain('Veggie tacos · Mexican');
    expect(all).toContain('20 min');
    expect(all).toContain('35 min');
  });

  it('hides the dinner panel and its Plan meals link when there are no dinner ideas, and leads a sparse week with first wins', () => {
    const tree = card(brief({
      isSparse: true, readinessPct: 0, weekCount: 0, conflictCount: 0, timeSavedMinutes: 0, dinnerIdeas: [],
      display: { version: 1, headline: 'sparse' },
      steps: [
        { id: 'meals', label: 'legacy meals', detail: 'legacy', href: '/dashboard/meals', done: false,
          display: { version: 1, kind: 'meals', dinnerTitle: null } },
      ],
    }));
    expect(allByName(tree, 'Plan meals')).toHaveLength(0);
    const all = text(tree);
    expect(all).not.toContain('Dinner ideas for this week');
    expect(all).not.toContain('Estimated planning time');
    expect(all).toContain('Your first wins');
    expect(all).toContain('Let’s make this week easier — a few quick wins to set up.');
    expect(all).toContain('0%');
    const only = byName(tree, 'Plan this week’s dinnersPick a few dinners so nights run smoother.', 'a');
    expect(only.props.href).toBe('/dashboard/meals');
  });
});
