// components/marketplace/matches-strip.tsx — the "Matches on the board" strip
// on the marketplace browse page. Each row is an open "wanted" request the
// family's own supply already satisfies, with two controls: "Got it" (mark the
// match as connected) and Dismiss. Both hide the row at once, call
// setMatchStatusAction with the row's id and the new status, and put the row
// back with the server's error when the write fails.
//
// The real component, rendered with tests/helpers/module-harness.tsx. Only the
// server action, the toast and the locale provider are module mocks.
// `useTransition` is modelled the way React runs an async transition: pending
// stays true until the action settles, and a rejection the action does not
// catch lands in `h.boundary` (React rethrows it to the nearest error boundary).
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { EnrichedMatch } from '@/lib/marketplace/matches-server';
import { allByName, byName, click, has, nodes, render, settle, text } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => {
  const state = (await import('./helpers/module-state')).createModuleState();
  return Object.assign(state, { boundary: [] as unknown[] });
});
const setMatchStatus = vi.hoisted(() => vi.fn());

vi.mock('react', async (original) => {
  const react = (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks) as typeof import('react');
  return {
    ...react,
    useTransition: () => {
      const [pending, setPending] = react.useState(false);
      return [pending, (run: () => unknown) => {
        setPending(true);
        Promise.resolve()
          .then(run)
          .catch((cause: unknown) => { h.boundary.push(cause); })
          .finally(() => setPending(false));
      }];
    },
  };
});
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/app/(app)/marketplace/actions', () => ({ setMatchStatusAction: setMatchStatus }));

const { MarketplaceMatchesStrip } = await import('@/components/marketplace/matches-strip');

function match(id: string, overrides: Partial<EnrichedMatch> = {}): EnrichedMatch {
  return {
    id,
    wantedId: `wanted-${id}`,
    supplyId: `supply-${id}`,
    supplyKind: 'lend',
    supplyKindLabel: 'To lend',
    score: 0.9,
    wantedTitle: `Wanted ${id}`,
    supplyTitle: `Supply ${id}`,
    supplyMemberName: null,
    reason: `Reason for ${id}`,
    ...overrides,
  };
}

const MATCHES = [
  match('m-ladder', { reason: 'Ana listed a ladder to lend, which fits "Need a ladder".', supplyMemberName: 'Ana' }),
  match('m-tent', { reason: 'Someone listed a tent for sale, which fits "Camping tent".', supplyKindLabel: 'For sale' }),
];

const strip = (matches: EnrichedMatch[] = MATCHES) => render(h.hooks, createElement(MarketplaceMatchesStrip, { matches }));
const rows = (tree: ReturnType<typeof strip>) => nodes(tree).filter((node) => node.type === 'li');
const rowOf = (tree: ReturnType<typeof strip>, reason: string) => {
  const row = rows(tree).find((node) => text(node).includes(reason));
  if (!row) throw new Error(`no row shows ${reason}`);
  return row;
};
const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
};

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts.success = [];
  h.toasts.error = [];
  h.boundary = [];
  setMatchStatus.mockReset();
});

describe('the marketplace matches strip', () => {
  it('lists each match with its reason, who listed the supply, and a count, and renders nothing when there is none', () => {
    const tree = strip();
    expect(has(tree, 'Matches on the board')).toBe(true);
    expect(rows(tree)).toHaveLength(2);
    expect(text(rowOf(tree, 'Need a ladder'))).toContain('To lend · Ana');
    expect(text(rowOf(tree, 'Camping tent'))).toContain('For sale');
    expect(text(rowOf(tree, 'Camping tent'))).not.toContain(' · ');
    const badge = nodes(tree).find((node) => node.type === 'span' && String(node.props.className).includes('rounded-full'));
    expect(text(badge)).toBe('2');

    resetHookSlots(h.hooks);
    expect(strip([])).toBeNull();
  });

  it('CONTROL-5829CBD787D5 the Got it button marks that match as connected, hides it and says so', async () => {
    const tree = strip();
    const gotIt = allByName(tree, 'Mark as connected', 'button');
    expect(gotIt).toHaveLength(2);
    const ladderButton = byName(rowOf(tree, 'Need a ladder'), 'Mark as connected', 'button');
    expect(ladderButton.props.type).toBe('button');
    expect(text(ladderButton)).toContain('Got it');
    expect(ladderButton.props.disabled).toBe(false);

    const reply = deferred<{ ok: true }>();
    setMatchStatus.mockReturnValueOnce(reply.promise);
    await click(ladderButton);
    expect(setMatchStatus).toHaveBeenCalledTimes(1);
    expect(setMatchStatus).toHaveBeenCalledWith('m-ladder', 'actioned');

    // While the write runs: the row is gone and the remaining buttons are disabled.
    const during = strip();
    expect(rows(during)).toHaveLength(1);
    expect(has(during, 'Need a ladder')).toBe(false);
    expect(byName(during, 'Mark as connected', 'button').props.disabled).toBe(true);
    expect(byName(during, 'Dismiss match', 'button').props.disabled).toBe(true);

    reply.resolve({ ok: true });
    await settle();
    const after = strip();
    expect(rows(after)).toHaveLength(1);
    expect(has(after, 'Camping tent')).toBe(true);
    expect(has(after, 'Need a ladder')).toBe(false);
    expect(byName(after, 'Mark as connected', 'button').props.disabled).toBe(false);
    const badge = nodes(after).find((node) => node.type === 'span' && String(node.props.className).includes('rounded-full'));
    expect(text(badge)).toBe('1');
    expect(h.toasts.success).toEqual(['Nice — marked as connected.']);
    expect(h.toasts.error).toEqual([]);
  });

  it('CONTROL-B16D4CB9E454 the Dismiss button dismisses that match, hides it and says so', async () => {
    const tree = strip();
    const dismiss = byName(rowOf(tree, 'Camping tent'), 'Dismiss match', 'button');
    expect(allByName(tree, 'Dismiss match', 'button')).toHaveLength(2);
    expect(dismiss.props.type).toBe('button');
    expect(dismiss.props.disabled).toBe(false);

    setMatchStatus.mockResolvedValueOnce({ ok: true });
    await click(dismiss);
    await settle();
    expect(setMatchStatus).toHaveBeenCalledTimes(1);
    expect(setMatchStatus).toHaveBeenCalledWith('m-tent', 'dismissed');

    const after = strip();
    expect(rows(after)).toHaveLength(1);
    expect(has(after, 'Camping tent')).toBe(false);
    expect(has(after, 'Need a ladder')).toBe(true);
    expect(h.toasts.success).toEqual(['Match dismissed.']);
  });

  it('CONTROL-B16D4CB9E454 dismissing the last match removes the whole strip', async () => {
    const only = [MATCHES[1]];
    const tree = strip(only);
    setMatchStatus.mockResolvedValueOnce({ ok: true });
    await click(byName(tree, 'Dismiss match', 'button'));
    await settle();
    expect(setMatchStatus).toHaveBeenCalledWith('m-tent', 'dismissed');
    expect(strip(only)).toBeNull();
  });

  it('CONTROL-5829CBD787D5 a refused Got it puts the match back and shows the server error', async () => {
    const tree = strip();
    setMatchStatus.mockResolvedValueOnce({ ok: false, error: 'Could not update the match.' });
    await click(byName(rowOf(tree, 'Need a ladder'), 'Mark as connected', 'button'));
    await settle();
    expect(setMatchStatus).toHaveBeenCalledWith('m-ladder', 'actioned');

    const after = strip();
    expect(rows(after)).toHaveLength(2);
    expect(has(after, 'Need a ladder')).toBe(true);
    expect(h.toasts.error).toEqual(['Could not update the match.']);
    expect(h.toasts.success).toEqual([]);
    expect(byName(rowOf(after, 'Need a ladder'), 'Mark as connected', 'button').props.disabled).toBe(false);
  });

  it('CONTROL-B16D4CB9E454 a refused Dismiss puts the match back and shows the server error', async () => {
    const tree = strip();
    setMatchStatus.mockResolvedValueOnce({ ok: false, error: 'You cannot change that match.' });
    await click(byName(rowOf(tree, 'Camping tent'), 'Dismiss match', 'button'));
    await settle();
    expect(setMatchStatus).toHaveBeenCalledWith('m-tent', 'dismissed');

    const after = strip();
    expect(rows(after)).toHaveLength(2);
    expect(has(after, 'Camping tent')).toBe(true);
    expect(h.toasts.error).toEqual(['You cannot change that match.']);
    expect(h.toasts.success).toEqual([]);
  });

  it('CONTROL-5829CBD787D5 a Got it that never reaches the server puts the match back and says the match could not be updated', async () => {
    const tree = strip();
    setMatchStatus.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await click(byName(rowOf(tree, 'Need a ladder'), 'Mark as connected', 'button'));
    await settle();
    expect(setMatchStatus).toHaveBeenCalledWith('m-ladder', 'actioned');

    expect(h.boundary).toEqual([]);
    const after = strip();
    expect(rows(after)).toHaveLength(2);
    expect(has(after, 'Need a ladder')).toBe(true);
    expect(h.toasts.error).toEqual(['Could not update the match.']);
    expect(h.toasts.success).toEqual([]);
    expect(byName(rowOf(after, 'Need a ladder'), 'Mark as connected', 'button').props.disabled).toBe(false);
  });

  it('CONTROL-B16D4CB9E454 a Dismiss that never reaches the server puts the match back and says the match could not be updated', async () => {
    const tree = strip();
    setMatchStatus.mockRejectedValueOnce(new Error('An unexpected response was received from the server.'));
    await click(byName(rowOf(tree, 'Camping tent'), 'Dismiss match', 'button'));
    await settle();
    expect(setMatchStatus).toHaveBeenCalledWith('m-tent', 'dismissed');

    expect(h.boundary).toEqual([]);
    const after = strip();
    expect(rows(after)).toHaveLength(2);
    expect(has(after, 'Camping tent')).toBe(true);
    expect(h.toasts.error).toEqual(['Could not update the match.']);
  });

  it('shows at most six matches while the count still reports all of them', () => {
    const many = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((id) => match(id));
    const tree = strip(many);
    expect(rows(tree)).toHaveLength(6);
    expect(has(tree, 'Reason for f')).toBe(true);
    expect(has(tree, 'Reason for g')).toBe(false);
    const badge = nodes(tree).find((node) => node.type === 'span' && String(node.props.className).includes('rounded-full'));
    expect(text(badge)).toBe('8');
  });
});
