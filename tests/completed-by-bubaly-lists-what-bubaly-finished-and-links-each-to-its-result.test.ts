// components/concierge/completed-by-bubaly.tsx — the "Completed by Bubaly"
// section on Home and on the AI dashboard. It is a server component with three
// kinds of control, all links: "All runs" in the header, "Try again" under a
// failed read, and one row link per finished run or agent action.
//
// The real component is awaited and its tree expanded with
// tests/helpers/module-harness.tsx; only the module boundaries are mocked —
// next/link (to a plain <a>), the request-scoped translator, and the client
// locale provider ErrorState reads.
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { allByName, byName, has, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import type { CompletedItem } from '@/lib/home/today';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('@/lib/i18n/server', async () => {
  const { getMessages: messages, translate: tr } = await import('@/lib/i18n/messages');
  return {
    getTranslations: async () => (key: string, params?: Record<string, string | number>) => tr(messages('en-US'), key, params),
    getLocaleContext: async () => ({ locale: { code: 'en-US' }, source: 'default', messages: messages('en-US') }),
  };
});

const { CompletedByBubaly } = await import('@/components/concierge/completed-by-bubaly');

type Props = Parameters<typeof CompletedByBubaly>[0];

async function section(props: Props): Promise<ReactNode> {
  const out = await CompletedByBubaly(props);
  return render(h.hooks, out as Parameters<typeof render>[1]);
}

const links = (tree: ReactNode): Node[] => nodes(tree).filter((node) => node.type === 'a');

// Noon UTC on 18 Dec 2026: every fixture below sits at noon UTC on its own day,
// so the date it prints is the same day in UTC, Los Angeles and Tokyo.
const NOW = Date.parse('2026-12-18T12:00:00Z');
const day = (n: number) => new Date(NOW - n * 86_400_000).toISOString();

const run: CompletedItem = {
  key: 'run:r-1', kind: 'run', title: 'Booked the dentist for Mia', detail: '3 of 3 steps completed.',
  href: '/dashboard/concierge/runs/r-1', at: day(10), partial: false,
  sources: [{ tool: 'calendar.createEvent', domain: 'calendar' }, { tool: 'calendar.updateEvent', domain: 'calendar' }, { tool: 'chores.assign', domain: 'chores' }],
  reason: 'Mia’s checkup was overdue.',
};
const partial: CompletedItem = {
  key: 'run:r-2', kind: 'run', title: 'Planned the weekend groceries', detail: '2 of 5 steps completed.',
  href: '/dashboard/concierge/runs/r-2', at: day(1), partial: true, sources: [], reason: null,
};
const activity: CompletedItem = {
  key: 'activity:a-1', kind: 'activity', title: 'Filed the school permission slip', detail: null,
  href: '/dashboard/documents', at: day(20), partial: false, sources: [], reason: null,
};

beforeEach(() => {
  resetHookSlots(h.hooks);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterEach(() => { vi.useRealTimers(); });

describe('Completed by Bubaly', () => {
  it('CONTROL-BECAF8A98F6A the All runs link in the header is named and opens the finished-run history', async () => {
    const tree = await section({ items: [run], historyHref: '/dashboard/concierge/runs?state=done' });
    expect(has(tree, 'Completed by Bubaly')).toBe(true);
    const heading = nodes(tree).find((node) => node.type === 'h2')!;
    expect(heading.props.id).toBe('completed-by-heading');
    expect(nodes(tree).find((node) => node.type === 'section')!.props['aria-labelledby']).toBe('completed-by-heading');

    const allRuns = byName(tree, 'All runs', 'a');
    expect(allRuns.props.href).toBe('/dashboard/concierge/runs?state=done');
    // Its chevron is decoration, not part of the name.
    const chevron = nodes(allRuns.props.children as ReactNode).find((node) => typeof node.type !== 'string' || node.type === 'svg');
    expect(chevron?.props['aria-hidden']).toBe(true);

    // Without a history page there is no dead "All runs" link.
    const bare = await section({ items: [run] });
    expect(allByName(bare, 'All runs', 'a')).toHaveLength(0);
  });

  it('CONTROL-D6BA4E2F1CBC the Try again link under a failed read reloads the page the section sits on, and the failure is not called "nothing finished"', async () => {
    const tree = await section({ items: [], error: 'Could not read finished runs.', retryHref: '/home', historyHref: '/dashboard/concierge/runs?state=done' });
    expect(has(tree, 'Could not read finished runs.')).toBe(true);
    expect(has(tree, 'Nothing finished yet')).toBe(false);
    expect(nodes(tree).some((node) => node.type === 'ul')).toBe(false);

    const retry = byName(tree, 'Try again', 'a');
    expect(retry.props.href).toBe('/home');
    // The header link stays alongside it.
    expect(links(tree).map((link) => link.props.href)).toEqual(['/dashboard/concierge/runs?state=done', '/home']);

    const onDashboard = await section({ items: [], error: 'Could not read finished runs.', retryHref: '/dashboard' });
    expect(byName(onDashboard, 'Try again', 'a').props.href).toBe('/dashboard');

    // A page that gives no retry target gets the error alone, not a dead link.
    const noRetry = await section({ items: [], error: 'Could not read finished runs.' });
    expect(has(noRetry, 'Could not read finished runs.')).toBe(true);
    expect(allByName(noRetry, 'Try again', 'a')).toHaveLength(0);
  });

  it('CONTROL-07A7EDB98BFE each finished row is one link to where its result lives, named by what got done, who acted, why, and when', async () => {
    const tree = await section({ items: [run, partial, activity] });
    const rows = nodes(tree).filter((node) => node.type === 'li');
    expect(rows).toHaveLength(3);
    const rowLinks = rows.map((row) => links(row.props.children as ReactNode));
    expect(rowLinks.map((l) => l.length)).toEqual([1, 1, 1]);
    const [first, second, third] = rowLinks.map((l) => l[0]);

    expect(first.props.href).toBe('/dashboard/concierge/runs/r-1');
    expect(second.props.href).toBe('/dashboard/concierge/runs/r-2');
    expect(third.props.href).toBe('/dashboard/documents');

    // The finished run: title, detail, one label per distinct tool domain, the
    // plan's reason, each line introduced for a screen reader, and its date.
    const firstName = text(first).replace(/\s+/g, ' ');
    expect(firstName).toContain('Booked the dentist for Mia');
    expect(firstName).toContain('3 of 3 steps completed.');
    expect(firstName).toContain('Done with Calendar · Chores');
    expect(firstName).toContain('Why Mia’s checkup was overdue.');
    expect(firstName).toContain('Dec 8');
    const source = nodes(first.props.children as ReactNode).find((node) => node.props['data-testid'] === 'completed-source')!;
    expect(nodes(source.props.children as ReactNode).find((node) => node.props.className === 'sr-only')).toBeDefined();

    // The partial run says so in words, and a day-old row reads "Yesterday".
    const warn = nodes(second.props.children as ReactNode).find((node) => node.props['aria-label'] === 'Partly done');
    expect(warn).toBeDefined();
    expect(text(second)).toContain('2 of 5 steps completed.');
    expect(text(second)).toContain('Yesterday');
    expect(nodes(second.props.children as ReactNode).some((node) => node.props['data-testid'] === 'completed-source')).toBe(false);
    expect(nodes(second.props.children as ReactNode).some((node) => node.props['data-testid'] === 'completed-reason')).toBe(false);

    // A finished row is not labelled partial; nothing invents a source or reason.
    expect(nodes(third.props.children as ReactNode).some((node) => node.props['aria-label'] === 'Partly done')).toBe(false);
    expect(text(third)).toContain('Filed the school permission slip');
    expect(text(third)).toContain('Nov 28');
    expect(text(third)).not.toContain('Done with');
    expect(text(third)).not.toContain('Why');
  });

  it('an empty ledger read says nothing has finished yet, with no row links', async () => {
    const tree = await section({ items: [], historyHref: '/dashboard/concierge/runs?state=done' });
    expect(has(tree, 'Nothing finished yet. The first thing Bubaly completes for your family lands here.')).toBe(true);
    expect(nodes(tree).some((node) => node.type === 'li')).toBe(false);
    expect(links(tree)).toHaveLength(1);
  });
});

