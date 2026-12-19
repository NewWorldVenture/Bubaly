// components/outcomes/outcomes-strip.tsx — the "Choose what to get done" strip
// on Home and the Command Center. It is a server component with three kinds of
// control, all links: "All outcomes", the "Refresh this page" link shown only
// when a household count failed to load, and one card per suggested outcome
// (ranked so the outcomes with work waiting come first) leading to its steps.
// Nothing here writes, so there is no role to refuse.
//
// The real OutcomesStrip, with the real discovery ranking, the real outcome
// registry and the real catalogues; only next/headers (the request's locale
// cookie) and next/link (navigation) are module boundaries.
import { isValidElement, type ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { allByName, byName, expand, nodes, text, type Node } from './helpers/module-harness';
import { createHookSlots } from './helpers/hook-slots';

const request = vi.hoisted(() => ({ cookie: undefined as string | undefined }));

vi.mock('next/headers', () => ({
  cookies: async () => ({ get: (name: string) => (name === 'bubaly-locale' && request.cookie ? { value: request.cookie } : undefined) }),
  headers: async () => ({ get: () => null }),
}));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));

const { OutcomesStrip } = await import('@/components/outcomes/outcomes-strip');

type Props = Parameters<typeof OutcomesStrip>[0];

async function strip(props: Props) {
  const element = await OutcomesStrip(props);
  expect(isValidElement(element)).toBe(true);
  return expand(element as ReactElement, createHookSlots());
}

const anchors = (tree: ReturnType<typeof expand>): Node[] => nodes(tree).filter((node) => node.type === 'a');

beforeEach(() => { request.cookie = undefined; });

it('the mocked cookie is the one the locale resolver reads', async () => {
  expect((await import('@/lib/i18n/locales')).LOCALE_COOKIE).toBe('bubaly-locale');
});

describe('the outcomes strip', () => {
  it('CONTROL-57DAD7C99CAF the All outcomes link is named and leads to the outcomes page', async () => {
    const tree = await strip({ href: '/home', snapshot: { openGrocery: 17, birthdaysSoon: 2 } });
    expect(text(tree)).toContain('Choose what to get done');
    const all = byName(tree, 'All outcomes', 'a');
    expect(all.props.href).toBe('/dashboard/outcomes');
    // A 44px touch target, as the rest of the page's links.
    expect(String(all.props.className)).toContain('min-h-11');

    request.cookie = 'de-DE';
    const german = await strip({ href: '/home', snapshot: { openGrocery: 17 } });
    expect(byName(german, 'Alle Vorhaben', 'a').props.href).toBe('/dashboard/outcomes');
    expect(allByName(german, 'All outcomes', 'a')).toHaveLength(0);
  });

  it('CONTROL-03BE9DEB47FC the Refresh this page link appears only when a count failed, and reloads the page the strip is on', async () => {
    const healthy = await strip({ href: '/home', snapshot: { overdueTasks: 0, openGrocery: 3 } });
    expect(allByName(healthy, 'Refresh this page', 'a')).toHaveLength(0);
    expect(nodes(healthy).filter((node) => node.props.role === 'status')).toHaveLength(0);

    const failedOnHome = await strip({ href: '/home', snapshot: { overdueTasks: null, openGrocery: 3 } });
    const status = nodes(failedOnHome).filter((node) => node.props.role === 'status');
    expect(status).toHaveLength(1);
    expect(text(status[0])).toContain('Some household counts are unavailable. You can still review the steps.');
    const homeRefresh = byName(status[0], 'Refresh this page', 'a');
    expect(homeRefresh.props.href).toBe('/home');

    const failedOnCommand = await strip({ href: '/dashboard/command-center', snapshot: { overdueChores: null } });
    expect(byName(failedOnCommand, 'Refresh this page', 'a').props.href).toBe('/dashboard/command-center');
    // The failed count is not shown as a zero, and the steps stay reachable.
    expect(text(failedOnCommand)).not.toContain('Overdue chores: 0');
    expect(anchors(failedOnCommand).filter((a) => String(a.props.href).startsWith('/dashboard/outcomes?outcome='))).toHaveLength(3);
  });

  it('CONTROL-35C1DA9F7EDB each outcome card links to that outcome’s steps, waiting work first, named by its title, counts and step total', async () => {
    const tree = await strip({ href: '/home', snapshot: { eventsToday: 0, overdueTasks: 0, openGrocery: 17, birthdaysSoon: 2 } });
    const cards = anchors(tree).filter((a) => String(a.props.href).startsWith('/dashboard/outcomes?outcome='));
    expect(cards.map((card) => card.props.href)).toEqual([
      '/dashboard/outcomes?outcome=feed_family',
      '/dashboard/outcomes?outcome=celebrate',
      '/dashboard/outcomes?outcome=run_today',
    ]);
    expect(text(cards[0])).toBe('Feed the FamilyItems on the shopping list: 17Review 4 connected steps');
    expect(text(cards[1])).toContain('Celebrate Together');
    expect(text(cards[1])).toContain('Birthdays in the next 14 days: 2');
    // Zero counts are not evidence: Run Today shows only its title and steps.
    expect(text(cards[2])).toMatch(/^Run Today(Review \d+ connected steps)$/);
    expect(text(cards[2])).not.toContain(': 0');

    request.cookie = 'de-DE';
    const german = await strip({ href: '/home', snapshot: { openGrocery: 17 } });
    const feed = anchors(german).find((a) => a.props.href === '/dashboard/outcomes?outcome=feed_family');
    expect(feed && text(feed)).toContain('Mahlzeiten für die Familie planen');
    expect(feed && text(feed)).toContain('4 zusammengehörige Schritte ansehen');
  });
});
