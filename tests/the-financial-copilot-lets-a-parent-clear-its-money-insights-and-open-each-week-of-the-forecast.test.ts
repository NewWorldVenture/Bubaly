// components/modules/money-timeline-module.tsx — the Financial Copilot
// (/dashboard/money-timeline). It shows the household's ranked money insights,
// which a parent or other adult can mark "Got it" or "Dismiss" (one row per
// family, so the choice speaks for the whole household), a Refresh that
// re-derives the insights on the server, a link to the Family CFO, and a
// 12-week forecast whose weeks open to show the money that leaves in them.
//
// The REAL MoneyTimelineModule, rendered with tests/helpers/module-harness.tsx.
// Only module boundaries are replaced: the two server actions, next/link, the
// locale provider (the real en-US catalogue) and React's hooks (hook slots).
import { existsSync } from 'node:fs';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CashflowTimeline, TimelineInsight } from '@/lib/finance/timeline';
import { allByName, byName, click, has, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const actions = vi.hoisted(() => ({
  setMoneyInsightStatusAction: vi.fn(),
  syncMoneyInsightsAction: vi.fn(),
}));
/** Every question the module asks before it acts; `h.confirmAnswer` answers. */
const asked = vi.hoisted(() => [] as { title: string; body?: string; confirmLabel?: string }[]);

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('@/app/(app)/dashboard/money-timeline/actions', () => actions);
vi.mock('@/components/ui/confirm', () => ({
  useConfirm: () => async (request: { title: string; body?: string; confirmLabel?: string }) => { asked.push(request); return h.confirmAnswer; },
}));

const { MoneyTimelineModule } = await import('@/components/modules/money-timeline-module');

const WARNING: TimelineInsight = {
  kind: 'low_balance',
  title: 'Your balance may dip below zero',
  detail: 'At the current pace your balance dips below zero the week of Mar 2.',
  severity: 'urgent',
  weekStart: '2026-03-02',
  amount: -140,
};
const WARNING_KEY = 'low_balance:2026-03-02';
const HEAVY: TimelineInsight = {
  kind: 'heavy_week',
  title: 'A heavy money week is coming',
  detail: 'Three bills land the week of Mar 9.',
  severity: 'watch',
  weekStart: '2026-03-09',
  amount: 820,
};
const HEAVY_KEY = 'heavy_week:2026-03-09';

const TIMELINE: CashflowTimeline = {
  weeks: [
    {
      weekStart: '2026-03-02', outflow: 1200, projectedBalance: -140, heavy: true,
      moments: [{ date: '2026-03-03', label: 'Rent', amount: 1200, kind: 'bill', category: 'housing', covered: true }],
      events: ['School trip'],
    },
    {
      weekStart: '2026-03-09', outflow: 820, projectedBalance: 400, heavy: false,
      moments: [{ date: '2026-03-10', label: 'Lisbon flights', amount: 820, kind: 'plan', category: null, source: 'vacation' }],
      events: [],
    },
    { weekStart: '2026-03-16', outflow: 0, projectedBalance: 400, heavy: false, moments: [], events: [] },
  ],
  startingBalance: 1060,
  totalOutflow: 2020,
  monthlyRecurring: 310,
  heaviestWeek: null,
  lowestBalance: -140,
  lowestBalanceWeek: '2026-03-02',
  insights: [WARNING, HEAVY],
  planOutflow: 820,
  scenarioOutflow: 0,
  coverage: { coveredCount: 1, coveredAmount: 1200, paidCount: 0, paidAmount: 0, openCount: 0, openAmount: 0, coveredBills: 1, paidBills: 0, openBills: 0, totalBills: 1 },
};

const INSIGHTS = [{ ...WARNING, key: WARNING_KEY }, { ...HEAVY, key: HEAVY_KEY }];

let props: { canManage: boolean; statusByKey: Record<string, string> };
const screen = () => render(h.hooks, createElement(MoneyTimelineModule, { timeline: TIMELINE, insights: INSIGHTS, ...props }));

/** The insight card whose heading is `title`. */
function card(tree: ReturnType<typeof screen>, title: string): Node {
  const found = nodes(tree).filter((n) => n.type === 'article' && text(n).includes(title));
  expect(found, `one card titled ${title}`).toHaveLength(1);
  return found[0];
}
const cards = (tree: ReturnType<typeof screen>) => nodes(tree).filter((n) => n.type === 'article');
const alerts = (tree: ReturnType<typeof screen>) => nodes(tree).filter((n) => n.props.role === 'alert').map(text);
/** The week disclosure whose label starts with the given week. */
const week = (tree: ReturnType<typeof screen>, label: string) => {
  const found = nodes(tree).filter((n) => n.type === 'button' && text(n).startsWith(label));
  expect(found, `one week row for ${label}`).toHaveLength(1);
  return found[0];
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  props = { canManage: true, statusByKey: {} };
  h.confirmAnswer = true;
  asked.length = 0;
  actions.setMoneyInsightStatusAction.mockReset().mockResolvedValue({ ok: true });
  actions.syncMoneyInsightsAction.mockReset().mockResolvedValue({ ok: true });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); });

describe('the Financial Copilot', () => {
  it('CONTROL-31AD7003CB66 Refresh re-derives the insights on the server, is disabled while it runs, and says when it failed', async () => {
    let tree = screen();
    const refresh = byName(tree, 'Refresh', 'button');
    expect(refresh.props.disabled).toBe(false);

    const pending = deferred<{ ok: boolean; error?: string }>();
    actions.syncMoneyInsightsAction.mockReturnValueOnce(pending.promise);
    const running = (refresh.props.onClick as () => Promise<void>)();
    tree = screen();
    expect(byName(tree, 'Refresh', 'button').props.disabled, 'no second refresh while one runs').toBe(true);
    expect(byName(card(tree, WARNING.title), 'Dismiss', 'button').props.disabled, 'nor a dismissal').toBe(true);
    expect(nodes(byName(tree, 'Refresh', 'button')).filter((n) => String(n.props.className ?? '').includes('animate-spin')), 'the icon spins').toHaveLength(1);
    pending.resolve({ ok: true });
    await running;
    await settle();

    expect(actions.syncMoneyInsightsAction).toHaveBeenCalledTimes(1);
    expect(actions.syncMoneyInsightsAction).toHaveBeenCalledWith();
    tree = screen();
    expect(byName(tree, 'Refresh', 'button').props.disabled).toBe(false);
    expect(alerts(tree)).toEqual([]);

    // A refused refresh is said, in the action's own words.
    actions.syncMoneyInsightsAction.mockResolvedValueOnce({ ok: false, error: 'Only a parent can do that.' });
    await click(byName(tree, 'Refresh', 'button'));
    tree = screen();
    expect(alerts(tree)).toEqual(['Only a parent can do that.']);

    // A transport failure gets the module's own sentence.
    actions.syncMoneyInsightsAction.mockRejectedValueOnce(new Error('network'));
    await click(byName(tree, 'Refresh', 'button'));
    tree = screen();
    expect(alerts(tree)).toEqual(['We could not refresh these notes. Please try again.']);

    // A reader who may not clear the household's notes is not offered it.
    resetHookSlots(h.hooks);
    props = { canManage: false, statusByKey: {} };
    tree = screen();
    expect(allByName(tree, 'Refresh', 'button')).toHaveLength(0);
    expect(has(tree, 'A parent or another adult clears these notes.')).toBe(true);
  });

  it('CONTROL-1FF545500BCF the Family CFO link is named and goes to the affordability check', () => {
    const tree = screen();
    const links = nodes(tree).filter((n) => n.type === 'a');
    expect(links).toHaveLength(1);
    const cfo = byName(tree, 'Ask “Can we afford it?” on the Family CFO', 'a');
    expect(cfo).toBe(links[0]);
    expect(cfo.props.href).toBe('/dashboard/family-cfo');
    expect(existsSync('app/(app)/dashboard/family-cfo/page.tsx')).toBe(true);
  });

  it('CONTROL-88A828476560 Got it saves the note as acknowledged for the family and marks the card Noted, and puts it back when the save is refused', async () => {
    let tree = screen();
    expect(cards(tree)).toHaveLength(2);
    const gotIt = byName(card(tree, WARNING.title), 'Got it', 'button');
    expect(gotIt.props.disabled).toBe(false);
    await click(gotIt);

    expect(actions.setMoneyInsightStatusAction).toHaveBeenCalledTimes(1);
    expect(actions.setMoneyInsightStatusAction).toHaveBeenCalledWith({
      insight: expect.objectContaining({ ...WARNING, key: WARNING_KEY }),
      status: 'acknowledged',
    });
    tree = screen();
    const warning = card(tree, WARNING.title);
    expect(text(warning)).toContain('Noted');
    expect(allByName(warning, 'Got it', 'button'), 'already acknowledged').toHaveLength(0);
    expect(allByName(warning, 'Dismiss', 'button')).toHaveLength(1);
    // The other card is untouched.
    expect(text(card(tree, HEAVY.title))).not.toContain('Noted');
    expect(alerts(tree)).toEqual([]);

    // A refused write takes the "Noted" back and says why.
    actions.setMoneyInsightStatusAction.mockResolvedValueOnce({ ok: false, error: 'That change was refused.' });
    await click(byName(card(tree, HEAVY.title), 'Got it', 'button'));
    expect(actions.setMoneyInsightStatusAction).toHaveBeenLastCalledWith({
      insight: expect.objectContaining({ ...HEAVY, key: HEAVY_KEY }),
      status: 'acknowledged',
    });
    tree = screen();
    expect(text(card(tree, HEAVY.title))).not.toContain('Noted');
    expect(allByName(card(tree, HEAVY.title), 'Got it', 'button')).toHaveLength(1);
    expect(alerts(tree)).toEqual(['That change was refused.']);
    // ...without undoing the first card's saved choice.
    expect(text(card(tree, WARNING.title))).toContain('Noted');
  });

  it('CONTROL-CDF47709DF1A Dismiss saves the note as dismissed for the family and removes the card, and brings it back when the save fails', async () => {
    let tree = screen();
    const dismiss = byName(card(tree, HEAVY.title), 'Dismiss', 'button');
    expect(dismiss.props.disabled).toBe(false);
    await click(dismiss);

    expect(actions.setMoneyInsightStatusAction).toHaveBeenCalledTimes(1);
    expect(actions.setMoneyInsightStatusAction).toHaveBeenCalledWith({
      insight: expect.objectContaining({ ...HEAVY, key: HEAVY_KEY }),
      status: 'dismissed',
    });
    tree = screen();
    expect(cards(tree).map(text).join(' ')).not.toContain(HEAVY.title);
    expect(cards(tree)).toHaveLength(1);

    // A transport failure is not a saved dismissal: the card comes back.
    actions.setMoneyInsightStatusAction.mockRejectedValueOnce(new Error('network'));
    await click(byName(card(tree, WARNING.title), 'Dismiss', 'button'));
    tree = screen();
    expect(cards(tree)).toHaveLength(1);
    expect(text(card(tree, WARNING.title))).toContain(WARNING.detail);
    expect(alerts(tree)).toEqual(['We could not save that. The note is still showing for your family.']);

    // Dismissing the last card leaves the manager's all-caught-up line.
    await click(byName(card(tree, WARNING.title), 'Dismiss', 'button'));
    tree = screen();
    expect(cards(tree)).toHaveLength(0);
    expect(has(tree, 'All caught up — you’ve cleared every insight.')).toBe(true);
  });

  it('CONTROL-CDF47709DF1A Dismiss asks first, naming the note and that it goes for the whole family, and a No keeps the card and writes nothing', async () => {
    let tree = screen();
    h.confirmAnswer = false;
    await click(byName(card(tree, WARNING.title), 'Dismiss', 'button'));
    expect(asked).toEqual([{
      title: `Dismiss “${WARNING.title}” for the whole family?`,
      body: 'It disappears for everyone in your family. Refreshing won’t bring it back, and there is no list to restore it from.',
      confirmLabel: 'Dismiss',
    }]);
    expect(actions.setMoneyInsightStatusAction, 'a No writes nothing').not.toHaveBeenCalled();
    tree = screen();
    expect(cards(tree)).toHaveLength(2);
    expect(text(card(tree, WARNING.title))).toContain(WARNING.detail);
    expect(byName(card(tree, WARNING.title), 'Dismiss', 'button').props.disabled).toBe(false);

    // A Yes dismisses it.
    h.confirmAnswer = true;
    await click(byName(card(tree, WARNING.title), 'Dismiss', 'button'));
    expect(asked).toHaveLength(2);
    expect(actions.setMoneyInsightStatusAction).toHaveBeenCalledWith({
      insight: expect.objectContaining({ ...WARNING, key: WARNING_KEY }),
      status: 'dismissed',
    });
    tree = screen();
    expect(cards(tree).map(text).join(' ')).not.toContain(WARNING.title);

    // Got it is not destructive and does not ask.
    await click(byName(card(tree, HEAVY.title), 'Got it', 'button'));
    expect(asked).toHaveLength(2);
  });

  it('CONTROL-F32FCE4B99ED a week of the forecast opens to show its own money and calendar, one week at a time, and an empty week is not offered', async () => {
    let tree = screen();
    const first = week(tree, 'Mar 2');
    const second = week(tree, 'Mar 9');
    const empty = week(tree, 'Mar 16');
    expect(first.props['aria-expanded']).toBe(false);
    expect(second.props['aria-expanded']).toBe(false);
    expect(has(tree, 'Rent')).toBe(false);
    expect(has(tree, 'Lisbon flights')).toBe(false);

    await click(first);
    tree = screen();
    expect(week(tree, 'Mar 2').props['aria-expanded']).toBe(true);
    expect(week(tree, 'Mar 9').props['aria-expanded']).toBe(false);
    expect(has(tree, 'Rent')).toBe(true);
    expect(has(tree, 'Covered')).toBe(true);
    expect(has(tree, 'On the calendar: School trip')).toBe(true);
    expect(has(tree, 'Lisbon flights')).toBe(false);

    // Opening the next week closes the first: they land on different items.
    await click(week(tree, 'Mar 9'));
    tree = screen();
    expect(week(tree, 'Mar 2').props['aria-expanded']).toBe(false);
    expect(week(tree, 'Mar 9').props['aria-expanded']).toBe(true);
    expect(has(tree, 'Rent')).toBe(false);
    expect(has(tree, 'Lisbon flights')).toBe(true);
    expect(has(tree, 'Trip')).toBe(true);

    // And the same button closes it again.
    await click(week(tree, 'Mar 9'));
    tree = screen();
    expect(week(tree, 'Mar 9').props['aria-expanded']).toBe(false);
    expect(has(tree, 'Lisbon flights')).toBe(false);

    // A week with nothing in it is not a disclosure and opens nothing.
    expect(empty.props.disabled).toBe(true);
    expect(empty.props['aria-expanded']).toBeUndefined();
    await click(week(tree, 'Mar 16'));
    tree = screen();
    expect(nodes(tree).filter((n) => n.type === 'button' && n.props['aria-expanded'] === true)).toHaveLength(0);
  });
});
