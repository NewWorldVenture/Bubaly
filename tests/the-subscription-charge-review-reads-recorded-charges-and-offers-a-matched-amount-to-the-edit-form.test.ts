// components/modules/subscription-price-history-review.tsx — the panel under
// each tracked subscription (SubscriptionsModule) that reads the family's
// recorded expense charges from /api/subscriptions/price-history and, only for
// a unique, complete, cadence-matched group, offers one recorded amount to the
// existing Edit form. Parents and adults with a current membership may run it;
// everyone else sees the button disabled with the reason.
//
// The real component, rendered with tests/helpers/module-harness.tsx. The only
// boundary mocked is the network (`fetch`); the response bodies are built with
// the real reviewSubscriptionPriceHistory, exactly as the route builds them.
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { byName, click, has, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import type { RecordedExpense, SubscriptionReviewContext } from '@/lib/finance/subscription-candidates';
import {
  reviewSubscriptionPriceHistory,
  type PriceHistorySubscription, type RecordedCharge, type SubscriptionPriceHistoryResponse,
} from '@/lib/finance/subscription-price-history';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);

const { SubscriptionPriceHistoryReview } = await import('@/components/modules/subscription-price-history-review');

const SUB_ID = '7c1e2a40-1111-4abc-8def-0123456789ab';
const subscription: PriceHistorySubscription = { id: SUB_ID, name: 'StreamFlix', costCents: 1299, cadence: 'monthly', note: null };
const parent: SubscriptionReviewContext = { familyId: 'fam-1', userId: 'user-1', memberId: 'mem-1', role: 'parent', active: true };
const window = { from: '2026-01-01', to: '2026-12-31' };

const expense = (id: string, date: string, amount: number, extra: Partial<RecordedExpense> = {}): RecordedExpense => ({
  id, name: 'StreamFlix', amount, type: 'expense', date, category: 'Entertainment',
  accountId: 'acct-1', memberId: 'mem-1', currency: 'USD', ...extra,
});

/** Three monthly charges; the price rose from 12.99 to 14.99 at the third. */
const matchedRows = [expense('rec-a', '2026-03-05', 12.99), expense('rec-b', '2026-04-05', 12.99), expense('rec-c', '2026-05-05', 14.99)];
/** The same name on two different accounts: two groups, so no attribution. */
const ambiguousRows = [
  ...matchedRows,
  expense('rec-x', '2026-03-09', 9.99, { accountId: 'acct-2' }),
  expense('rec-y', '2026-04-09', 9.99, { accountId: 'acct-2' }),
];

function body(rows: RecordedExpense[], context = parent): SubscriptionPriceHistoryResponse {
  return { familyId: context.familyId, context, history: reviewSubscriptionPriceHistory(rows, subscription, window, rows.length) };
}

type Reply = { ok: boolean; status: number; json: () => Promise<unknown> };
const reply = (payload: unknown, status = 200): Reply => ({ ok: status >= 200 && status < 300, status, json: async () => payload });
const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Reply>>();

function view(context = parent, onPrefill: (charge: RecordedCharge) => void = () => {}) {
  return render(h.hooks, createElement(SubscriptionPriceHistoryReview, { context, subscription, onPrefill }));
}
const reviewButton = (tree: ReturnType<typeof view>) => byName(tree, 'Review recorded charges for StreamFlix', 'button');
const byRole = (tree: ReturnType<typeof view>, role: string) => nodes(tree).filter((node) => node.props.role === role);
const all = (tree: ReturnType<typeof view>, type: string) => nodes(tree).filter((node) => node.type === type);

beforeEach(() => {
  resetHookSlots(h.hooks);
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('the recorded-charge review under a tracked subscription', () => {
  it('CONTROL-DB2DB10557D8 the Review recorded charges button reads this subscription\'s charges, shows the pending state, then the history, and refreshes', async () => {
    let tree = view();
    const section = nodes(tree).find((node) => node.type === 'section')!;
    expect(section.props['aria-label']).toBe('Recorded charge history for StreamFlix');
    let button = reviewButton(tree);
    expect(button.props.type).toBe('button');
    expect(button.props.disabled).toBe(false);
    expect(text(button)).toBe('Review recorded charges');
    expect(has(tree, 'A current parent or adult membership is required')).toBe(false);

    let answer!: (value: Reply) => void;
    fetchMock.mockImplementationOnce(() => new Promise<Reply>((resolve) => { answer = resolve; }));
    await click(button);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`/api/subscriptions/price-history?subscriptionId=${SUB_ID}`);
    expect(init).toMatchObject({ credentials: 'same-origin', cache: 'no-store' });
    expect(init.signal).toBeInstanceOf(AbortSignal);

    // Pending: the button is disabled and says so; a status line announces the read.
    tree = view();
    button = reviewButton(tree);
    expect(button.props.disabled).toBe(true);
    expect(text(button)).toBe('Reading charges...');
    expect(byRole(tree, 'status').map(text)).toEqual(['Reading authorized recorded charges...']);
    // A second press while reading does not start a second request.
    await click(button);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    answer(reply(body(matchedRows)));
    await settle();
    await settle();
    tree = view();
    button = reviewButton(tree);
    expect(button.props.disabled).toBe(false);
    expect(text(button)).toBe('Refresh recorded charges');
    expect(byRole(tree, 'status').map(text)).toEqual([body(matchedRows).history.reason]);
    expect(has(tree, 'Source window: 2026-01-01 to 2026-12-31. Read 3 of 3 accessible expense records in this window.')).toBe(true);
    expect(byRole(tree, 'alert')).toHaveLength(0);

    // Refresh reads again and shows the new answer: one charge no longer matches.
    fetchMock.mockResolvedValueOnce(reply(body(matchedRows.slice(0, 2))));
    await click(button);
    await settle();
    tree = view();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(has(tree, 'Read 2 of 2 accessible expense records')).toBe(true);
    expect(has(tree, 'StreamFlix: 2 uniquely dated recorded charges, cadence unconfirmed')).toBe(true);
    expect(allUseButtons(tree)).toHaveLength(0);
  });

  it('CONTROL-DB2DB10557D8 the Review button stays disabled for a child, an inactive member or a missing membership, and reads nothing', async () => {
    for (const context of [
      { ...parent, role: 'child' },
      { ...parent, active: false },
      { ...parent, memberId: null },
    ] satisfies SubscriptionReviewContext[]) {
      resetHookSlots(h.hooks);
      const tree = view(context);
      const button = reviewButton(tree);
      expect(button.props.disabled).toBe(true);
      expect(has(tree, 'A current parent or adult membership is required to review recorded charges.')).toBe(true);
      await click(button);
      expect(fetchMock).not.toHaveBeenCalled();
    }
    // An adult may review.
    resetHookSlots(h.hooks);
    expect(reviewButton(view({ ...parent, role: 'adult' })).props.disabled).toBe(false);
  });

  it('CONTROL-DB2DB10557D8 the Review button shows the server\'s refusal, and refuses a response for another family', async () => {
    fetchMock.mockResolvedValueOnce(reply({ code: 'role_required', error: 'A parent or adult must review recorded charges.' }, 403));
    let tree = view();
    await click(reviewButton(tree));
    tree = view();
    expect(byRole(tree, 'alert').map(text)).toEqual(['A parent or adult must review recorded charges.']);
    expect(text(reviewButton(tree))).toBe('Refresh recorded charges');
    expect(all(tree, 'details')).toHaveLength(0);

    fetchMock.mockResolvedValueOnce(reply(body(matchedRows, { ...parent, familyId: 'fam-other' })));
    await click(reviewButton(tree));
    tree = view();
    expect(byRole(tree, 'alert').map(text)).toEqual(['The recorded-charge review did not match the current account, family or subscription. Refresh and try again.']);
    expect(all(tree, 'details')).toHaveLength(0);
    expect(has(tree, 'Source: transactions/')).toBe(false);
  });

  it('CONTROL-DB2DB10557D8 the Review button shows the retry message, not a parser or network exception, when the read fails without a JSON answer', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: false, status: 502,
      json: async () => { throw new SyntaxError('Unexpected token \'<\', "<!DOCTYPE "... is not valid JSON'); },
    });
    let tree = view();
    await click(reviewButton(tree));
    tree = view();
    expect(byRole(tree, 'alert').map(text)).toEqual(['Recorded charges could not be reviewed. Try again.']);
    expect(has(tree, 'DOCTYPE')).toBe(false);

    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await click(reviewButton(tree));
    tree = view();
    expect(byRole(tree, 'alert').map(text)).toEqual(['Recorded charges could not be reviewed. Try again.']);
    expect(text(reviewButton(tree))).toBe('Refresh recorded charges');
    expect(reviewButton(tree).props.disabled).toBe(false);
  });

  it('CONTROL-486EFB2C29F4 each charge group\'s summary names the group, its charge count and cadence, and a unique match starts expanded while ambiguous groups start collapsed', async () => {
    fetchMock.mockResolvedValueOnce(reply(body(matchedRows)));
    let tree = view();
    await click(reviewButton(tree));
    tree = view();
    let details = all(tree, 'details');
    expect(details).toHaveLength(1);
    // The summary is the details' first child, so it is the disclosure's toggle.
    let summary = nodes(details[0].props.children as never)[0];
    expect(summary.type).toBe('summary');
    expect(text(summary)).toBe('StreamFlix: 3 uniquely dated recorded charges, approximately monthly');
    expect(details[0].props.open).toBe(true);
    expect(String(summary.props.className)).toContain('focus-visible:outline');

    fetchMock.mockResolvedValueOnce(reply(body(ambiguousRows)));
    await click(reviewButton(tree));
    tree = view();
    details = all(tree, 'details');
    expect(details).toHaveLength(2);
    expect(details.map((d) => d.props.open)).toEqual([undefined, undefined]);
    const summaries = details.map((d) => nodes(d.props.children as never)[0]);
    expect(summaries.every((s) => s.type === 'summary')).toBe(true);
    expect(summaries.map(text).sort()).toEqual([
      'StreamFlix: 2 uniquely dated recorded charges, cadence unconfirmed',
      'StreamFlix: 3 uniquely dated recorded charges, approximately monthly',
    ]);
    summary = summaries[0];
    expect(text(summary)).toContain('StreamFlix');
  });

  it('CONTROL-71F658B1DDF4 each charge\'s source link is named by its record and jumps to that charge\'s recorded source on the page', async () => {
    fetchMock.mockResolvedValueOnce(reply(body(matchedRows)));
    let tree = view();
    await click(reviewButton(tree));
    tree = view();
    const links = all(tree, 'a');
    expect(links.map(text)).toEqual(['Source: transactions/rec-a', 'Source: transactions/rec-b', 'Source: transactions/rec-c']);
    const link = byName(tree, 'Source: transactions/rec-c', 'a');
    expect(link.props.href).toBe(`#charge-source-${SUB_ID}-rec-c`);
    const targets = nodes(tree).filter((node) => node.props.id === `charge-source-${SUB_ID}-rec-c`);
    expect(targets).toHaveLength(1);
    expect(text(targets[0])).toBe('Recorded source: StreamFlix, 2026-05-05, USD 14.99; account acct-1; member mem-1.');
    // Every link has exactly one target on the page.
    for (const each of links) {
      expect(nodes(tree).filter((node) => `#${String(node.props.id)}` === each.props.href)).toHaveLength(1);
    }
  });

  it('CONTROL-661B524714EC the Use amount button hands that exact recorded charge to the edit form, and only a unique complete match offers it', async () => {
    const onPrefill = vi.fn<(charge: RecordedCharge) => void>();
    fetchMock.mockResolvedValueOnce(reply(body(matchedRows)));
    let tree = view(parent, onPrefill);
    await click(reviewButton(tree));
    tree = view(parent, onPrefill);
    const uses = allUseButtons(tree);
    expect(uses.map(text)).toEqual(['Use USD 12.99 in Edit form', 'Use USD 12.99 in Edit form', 'Use USD 14.99 in Edit form']);
    expect(has(tree, 'Compared with tracked amount: USD 2.00 higher.')).toBe(true);
    const use = byName(tree, 'Use USD 14.99 in Edit form', 'button');
    expect(use.props.type).toBe('button');
    await click(use);
    expect(onPrefill).toHaveBeenCalledTimes(1);
    expect(onPrefill).toHaveBeenCalledWith(expect.objectContaining({ recordId: 'rec-c', date: '2026-05-05', amountCents: 1499, currency: 'USD' }));
    await click(uses[0]);
    expect(onPrefill).toHaveBeenLastCalledWith(expect.objectContaining({ recordId: 'rec-a', amountCents: 1299 }));

    // Ambiguous groups list their charges but offer nothing to prefill.
    fetchMock.mockResolvedValueOnce(reply(body(ambiguousRows)));
    await click(reviewButton(tree));
    tree = view(parent, onPrefill);
    expect(all(tree, 'li')).toHaveLength(5);
    expect(allUseButtons(tree)).toHaveLength(0);
  });

  it('CONTROL-661B524714EC a Use amount button pressed after a refresh started does not prefill from the old answer', async () => {
    const onPrefill = vi.fn<(charge: RecordedCharge) => void>();
    fetchMock.mockResolvedValueOnce(reply(body(matchedRows)));
    let tree = view(parent, onPrefill);
    await click(reviewButton(tree));
    tree = view(parent, onPrefill);
    const stale = byName(tree, 'Use USD 14.99 in Edit form', 'button');
    fetchMock.mockImplementationOnce(() => new Promise<Reply>(() => {}));
    await click(reviewButton(tree));
    // The old tree's button, pressed while the refresh is reading.
    await click(stale);
    expect(onPrefill).not.toHaveBeenCalled();
    tree = view(parent, onPrefill);
    expect(allUseButtons(tree)).toHaveLength(0);
  });
});

function allUseButtons(tree: ReturnType<typeof view>): Node[] {
  return all(tree, 'button').filter((node) => /^Use USD /.test(text(node)));
}
