// components/wishlists/before-you-buy.tsx — the "Before you buy" panel on a
// wish card (components/modules/wishlists-module.tsx, someone else's list). It
// opens a dialog, asks the family-scoped advisor (adviseBeforeBuying) about the
// wish, and shows the verdict, what the family already owns, the budget and a
// way to check again. A failed check is a retryable error, never a calm empty.
//
// The real BeforeYouBuy and the real ErrorState, rendered with
// tests/helpers/module-harness.tsx. Mocked at module boundaries only: the
// server action, the Modal/Button chrome and the AI insight button.
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { byName, click, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import type { BeforeYouBuyResult } from '@/app/(app)/dashboard/wishlists/actions';
import type { PurchaseAdvice } from '@/lib/purchases/advisor';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const advise = vi.hoisted(() => vi.fn());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/app/(app)/dashboard/wishlists/actions', () => ({ adviseBeforeBuying: advise }));
vi.mock('@/components/ai/ai-insight', async () => {
  const react = await import('react');
  return {
    AiInsight: (props: Record<string, unknown>) =>
      react.createElement('aside', { 'data-kind': props.kind, 'data-label': props.label, 'data-params': JSON.stringify(props.params) }),
  };
});

const { BeforeYouBuy } = await import('@/components/wishlists/before-you-buy');

type PanelProps = { text: string; priceDollars?: number | null; url?: string | null; wishId?: string | null };
const WISH: PanelProps = { text: 'Noise cancelling headphones', priceDollars: 120, url: 'https://shop.example/hp', wishId: 'wish-7' };

function advice(overrides: Partial<PurchaseAdvice> = {}): PurchaseAdvice {
  return {
    verdict: 'conflict',
    reason: 'over_budget',
    duplicates: [{
      source: 'inventory', id: 'inv-1', name: 'Studio headphones', detail: 'Living room shelf',
      brand: 'Sony', model: 'WH-1000XM4', matchedOn: ['name'], matchedTokens: 1, status: 'lent',
    }],
    compatibility: [],
    preferences: [{ id: 'fact-1', memberId: null, category: 'preferences', label: 'Audio', value: 'Prefers over-ear', isPinned: false }],
    alreadyOnList: [{ id: 'wish-9', memberId: 'm-2', title: 'Wireless headphones', priceCents: 9900, purchased: true }],
    budget: {
      category: 'Electronics', limitCents: 50000, spentCents: 45000, remainingBeforeCents: 5000,
      remainingAfterCents: -7000, verdict: 'conflict', unbudgeted: false,
    },
    tokens: ['headphones'],
    priceCents: 12000,
    categoryGuess: null,
    ...overrides,
  };
}

const answered = (a: PurchaseAdvice, budgetRestricted = false): BeforeYouBuyResult =>
  ({ ok: true, advice: a, budgetRestricted, memoryRestricted: false });

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

const view = (props: PanelProps = WISH) => render(h.hooks, createElement(BeforeYouBuy, props));
const dialogs = (tree: ReturnType<typeof view>) => nodes(tree).filter((n) => n.props.role === 'dialog');
const trigger = (tree: ReturnType<typeof view>): Node => byName(tree, 'Before you buy', 'button');
const logged = vi.spyOn(console, 'error');

async function openPanel(props: PanelProps = WISH) {
  await click(trigger(view(props)));
  view(props);
  await vi.waitFor(() => expect(advise).toHaveBeenCalled());
  await new Promise((r) => setTimeout(r, 0));
  return view(props);
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  advise.mockReset();
  logged.mockReset().mockImplementation(() => {});
});

describe('Before you buy', () => {
  it('CONTROL-DE08C237B0F4 the Before you buy button opens the dialog, asks the advisor about this wish (excluding the wish itself) and shows the verdict', async () => {
    const pending = deferred<BeforeYouBuyResult>();
    advise.mockReturnValueOnce(pending.promise);

    const closed = view();
    expect(dialogs(closed)).toHaveLength(0);
    const button = trigger(closed);
    expect(button.props.type).toBe('button');
    expect(advise).not.toHaveBeenCalled();

    await click(button);
    const loading = view();
    expect(dialogs(loading)).toHaveLength(1);
    expect(dialogs(loading)[0].props['aria-label']).toBe('Before you buy');
    expect(advise).toHaveBeenCalledTimes(1);
    expect(advise).toHaveBeenCalledWith({
      text: 'Noise cancelling headphones', priceDollars: 120, url: 'https://shop.example/hp', excludeWishId: 'wish-7',
    });
    expect(text(loading)).toContain('Checking what you already own…');
    expect(text(loading)).not.toContain('This needs a decision');

    pending.resolve(answered(advice()));
    await new Promise((r) => setTimeout(r, 0));
    const shown = view();
    const screen = text(shown);
    expect(screen).not.toContain('Checking what you already own…');
    expect(screen).toContain('Noise cancelling headphones');
    expect(screen).toContain('This needs a decision');
    expect(screen).toContain('This would take the Electronics budget over its limit.');
    expect(screen).toContain('Studio headphones');
    expect(screen).toContain('Home inventory');
    expect(screen).toContain('Sony WH-1000XM4');
    expect(screen).toContain('Living room shelf');
    expect(screen).toContain('Lent out');
    expect(screen).toContain('Prefers over-ear');
    expect(screen).toContain('Wireless headphones');
    expect(screen).toContain('already bought');
    expect(screen).toContain('Electronics: $450 of $500 used · -$70 left after this.');
    const insight = nodes(shown).find((n) => n.type === 'aside')!;
    expect(insight.props['data-kind']).toBe('purchase_advisor');
    expect(insight.props['data-label']).toBe('Market ideas');
    expect(JSON.parse(insight.props['data-params'] as string)).toEqual({ item: 'Noise cancelling headphones', priceCents: 12000, wishId: 'wish-7' });
  });

  it('CONTROL-DE08C237B0F4 a wish with no price or link asks with nulls and says a price is needed for the budget check', async () => {
    advise.mockResolvedValueOnce(answered(advice({ verdict: 'clear', reason: 'clear', duplicates: [], preferences: [], alreadyOnList: [], budget: null, priceCents: null })));
    const screen = text(await openPanel({ text: 'Board game' }));
    expect(advise).toHaveBeenCalledWith({ text: 'Board game', priceDollars: null, url: null, excludeWishId: null });
    expect(screen).toContain('Nothing in the way');
    expect(screen).toContain('Add a price to this wish to check it against your budgets.');
  });

  it('CONTROL-59BFC1C5C0C7 the dialog closes on its own onClose and reopening keeps the answer without asking again', async () => {
    advise.mockResolvedValueOnce(answered(advice(), true));
    const open = await openPanel();
    expect(text(open)).toContain('The household budget is private to the adults in this family, so the money check was skipped.');
    const [dialog] = dialogs(open);
    expect(typeof dialog.props.onClose).toBe('function');

    (dialog.props.onClose as () => void)();
    const closed = view();
    expect(dialogs(closed)).toHaveLength(0);
    expect(text(closed)).not.toContain('This needs a decision');

    await click(trigger(closed));
    const reopened = view();
    expect(dialogs(reopened)).toHaveLength(1);
    expect(text(reopened)).toContain('This needs a decision');
    expect(advise).toHaveBeenCalledTimes(1);
  });

  it('CONTROL-625CDDDFB71E a refused check shows the advisor error with Try again, which asks again and shows the answer', async () => {
    advise
      .mockResolvedValueOnce({ ok: false, error: 'Could not check what you already own. Refresh and try again.' })
      .mockResolvedValueOnce(answered(advice({ verdict: 'tight', reason: 'budget_tight' })));
    const failed = await openPanel();
    expect(text(failed)).toContain('Could not check what you already own. Refresh and try again.');
    expect(text(failed)).not.toContain('Worth a second look');

    const retry = byName(failed, 'Try again', 'button');
    await click(retry);
    expect(advise).toHaveBeenCalledTimes(2);
    expect(advise).toHaveBeenLastCalledWith({
      text: 'Noise cancelling headphones', priceDollars: 120, url: 'https://shop.example/hp', excludeWishId: 'wish-7',
    });
    const fixed = view();
    expect(text(fixed)).toContain('Worth a second look');
    expect(text(fixed)).not.toContain('Could not check what you already own');
  });

  it('CONTROL-625CDDDFB71E a check that throws shows the translated error, never an empty answer', async () => {
    advise.mockRejectedValueOnce(new Error('network down'));
    const failed = await openPanel();
    expect(text(failed)).toContain('Could not check this purchase. Try again.');
    expect(text(failed)).not.toContain('Nothing in the way');
    expect(byName(failed, 'Try again', 'button')).toBeTruthy();
    expect(logged).toHaveBeenCalledWith('[purchase-advisor] advice request failed', expect.any(Error));
  });

  it('CONTROL-2FF3D898B9C1 Check again asks the advisor again and replaces the verdict on screen', async () => {
    advise
      .mockResolvedValueOnce(answered(advice()))
      .mockResolvedValueOnce(answered(advice({
        verdict: 'clear', reason: 'clear', duplicates: [], alreadyOnList: [],
        budget: { category: 'Electronics', limitCents: 80000, spentCents: 10000, remainingBeforeCents: 70000, remainingAfterCents: 58050, verdict: 'clear', unbudgeted: false },
      })));
    const first = await openPanel();
    expect(text(first)).toContain('This needs a decision');

    const again = byName(first, 'Check again', 'button');
    expect(again.props.type).toBe('button');
    await click(again);
    expect(advise).toHaveBeenCalledTimes(2);
    const second = view();
    const screen = text(second);
    expect(screen).toContain('Nothing in the way');
    expect(screen).not.toContain('This needs a decision');
    expect(screen).not.toContain('Studio headphones');
    expect(screen).toContain('Electronics: $100 of $800 used · $580.50 left after this.');
  });
  it('CONTROL-59BFC1C5C0C7 reopening after the wish changed asks about the wish as it is now, not the old answer', async () => {
    advise
      .mockResolvedValueOnce(answered(advice()))
      .mockResolvedValueOnce(answered(advice({
        verdict: 'clear', reason: 'clear', duplicates: [], alreadyOnList: [], preferences: [], priceCents: 3000,
        budget: { category: 'Electronics', limitCents: 50000, spentCents: 45000, remainingBeforeCents: 5000, remainingAfterCents: 2000, verdict: 'clear', unbudgeted: false },
      })));
    const first = await openPanel();
    expect(text(first)).toContain('This needs a decision');
    (dialogs(first)[0].props.onClose as () => void)();

    // The wish's owner cut the price; the list re-read and the card re-rendered.
    const edited: PanelProps = { ...WISH, text: 'Noise cancelling earbuds', priceDollars: 30 };
    await click(trigger(view(edited)));
    view(edited);
    await new Promise((r) => setTimeout(r, 0));
    const reopened = view(edited);
    expect(advise).toHaveBeenCalledTimes(2);
    expect(advise).toHaveBeenLastCalledWith({
      text: 'Noise cancelling earbuds', priceDollars: 30, url: 'https://shop.example/hp', excludeWishId: 'wish-7',
    });
    const screen = text(reopened);
    expect(screen).toContain('Noise cancelling earbuds');
    expect(screen).toContain('Nothing in the way');
    expect(screen).not.toContain('This needs a decision');
    expect(screen).toContain('Electronics: $450 of $500 used · $20 left after this.');
  });
});
