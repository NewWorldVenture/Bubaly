// components/wallet/child-detail-view.tsx — one child's wallet: the balance and
// its buckets, the card preview, the AI money coach, goals, the activity feed
// with its statement download, and four dialogs that move or ask for money
// (request to spend, add funds, send to a sibling, ask for more allowance).
//
// Every control is driven here the way a user would: click, type, pick, submit.
// The outcome is read from the server action's arguments, the screen, the
// toasts and the router refresh that re-reads the page.
//
// The REAL ChildDetailView, rendered with tests/helpers/module-harness.tsx.
// Only module boundaries are replaced: the four server actions, the router,
// `fetch` (the coach route), toast, the locale provider, next/link and the UI
// primitives (plain host elements). The wallet helpers, the formatters and the
// family clock are the real ones.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { allByName, byName, change, click, form, has, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const actions = vi.hoisted(() => ({
  addFundsAction: vi.fn(), requestSpendAction: vi.fn(), sendMoneyAction: vi.fn(), requestAllowanceAction: vi.fn(),
}));
const router = vi.hoisted(() => ({ refresh: vi.fn() }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/app/(app)/wallet/actions', () => actions);
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/states', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/avatar', async () => (await import('./helpers/module-harness')).ui);

const { ChildDetailView } = await import('@/components/wallet/child-detail-view');

type ViewProps = Parameters<typeof ChildDetailView>[0];
type Txn = ViewProps['history'][number];

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);

const CHILD: ViewProps['child'] = {
  id: 'cw-mina', name: 'Mina', color: null, total: 10000,
  buckets: { spend: 4000, save: 3000, give: 1000, invest: 2000, goal: 0 },
  split: { spend: 40, save: 30, give: 10, invest: 20 },
  approvalThresholdCents: 5000, spendable: 3500,
};
const SIBLINGS: ViewProps['siblings'] = [
  { id: 'cw-ben', name: 'Ben', color: null },
  { id: 'cw-cy', name: 'Cy', color: null },
];
const GOALS: ViewProps['goals'] = [
  { id: 'goal-bike', title: 'New bike', target_cents: 20000, saved_cents: 5000, status: 'active' },
  { id: 'goal-skates', title: 'Roller skates', target_cents: 4000, saved_cents: 4000, status: 'reached' },
];
const txn = (id: string, day: string, description: string): Txn => ({
  id, child_wallet_id: 'cw-mina', type: 'parent_top_up', status: 'completed', direction: 'credit',
  amount_cents: 500, description, created_at: `${day}T12:00:00Z`, bucket_kind: 'spend', metadata: null,
});
// Five days, newest first, as the page hands them over.
const HISTORY: Txn[] = [
  txn('t5', '2026-10-10', 'Saturday top-up'),
  txn('t4', '2026-10-09', 'Friday top-up'),
  txn('t3', '2026-10-08', 'Thursday top-up'),
  txn('t2', '2026-10-07', 'Wednesday top-up'),
  txn('t1', '2026-10-06', 'Tuesday top-up'),
];

const fetchMock = vi.fn();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-10T15:00:00Z'));
  resetHookSlots(h.hooks);
  h.toasts = { success: [], error: [] };
  h.timeZone = 'UTC';
  for (const action of Object.values(actions)) action.mockReset();
  router.refresh.mockReset();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

let props: ViewProps;
/** The page as a parent with two other children sees it, unless a case says otherwise. */
function view(over: Partial<ViewProps> = {}): ReactNode {
  props = { child: CHILD, goals: GOALS, history: HISTORY, canManage: true, siblings: SIBLINGS, ...over };
  return screen();
}
const screen = () => render(h.hooks, createElement(ChildDetailView, props));

const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const dialogTitles = (tree: ReactNode) => dialogs(tree).map((node) => node.props['aria-label']);
function dialog(tree: ReactNode): Node {
  const open = dialogs(tree);
  expect(open).toHaveLength(1);
  return open[0];
}

/** The control a Field wraps, found by the label the user reads. */
function field(scope: ReactNode, label: string): Node {
  const wrapper = nodes(scope).find((node) => node.type === 'label' && Array.isArray(node.props.children) && node.props.children[0] === label);
  if (!wrapper) throw new Error(`no field labelled ${label}`);
  const control = nodes(wrapper.props.children as ReactNode).find((node) => node.type === 'input' || node.type === 'select');
  if (!control) throw new Error(`field ${label} holds no control`);
  return control;
}
function byTitle(scope: ReactNode, title: string): Node {
  const found = nodes(scope).filter((node) => node.type === 'button' && node.props.title === title);
  expect(found).toHaveLength(1);
  return found[0];
}
const link = (tree: ReactNode, name: string) => {
  const found = allByName(tree, name, 'a');
  expect(found).toHaveLength(1);
  return found[0];
};
/** The submit button of the open form: the one button of type submit inside it. */
function submitButton(tree: ReactNode, name: string): Node {
  const inForm = nodes(form(tree)).filter((node) => node.type === 'button' && node.props.type === 'submit');
  expect(inForm).toHaveLength(1);
  expect(text(inForm[0]).trim()).toBe(name);
  return inForm[0];
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

/** Click a page control and return the screen as it is afterwards. */
async function press(tree: ReactNode, name: string): Promise<ReactNode> {
  const found = allByName(tree, name, 'button');
  expect(found).toHaveLength(1);
  await click(found[0]);
  return screen();
}
/** Type into (or pick in) a field and return the screen as it is afterwards. */
function type(control: Node, value: string): ReactNode {
  change(control, value);
  return screen();
}

const REQUEST_TITLE = 'Request to spend — Mina';
const ADD_TITLE = 'Add funds — Mina';
const SEND_TITLE = 'Send from Mina';
const ALLOWANCE_TITLE = 'Request allowance — Mina';
const AMOUNT_ERROR = 'Enter an amount greater than $0.';
const QUICK = ['$5', '$10', '$20', '$50'];

/** The four quick-amount buttons of the open dialog, in order. */
function quickButtons(tree: ReactNode): Node[] {
  const found = nodes(form(tree)).filter((node) => node.type === 'button' && QUICK.includes(text(node).trim()));
  expect(found.map((node) => text(node).trim())).toEqual(QUICK);
  expect(found.map((node) => node.props.type)).toEqual(['button', 'button', 'button', 'button']);
  return found;
}

describe("the child wallet page's links", () => {
  it('CONTROL-89A08AE6A0F4 the All wallets link goes back to the wallet', () => {
    expect(link(view(), 'All wallets').props.href).toBe('/wallet');
  });

  it('CONTROL-2A126763B74A the Open card setup link on the card preview goes to the cards page', () => {
    const tree = view();
    expect(has(tree, t('childDetail.noPaymentCardIssued'))).toBe(true);
    expect(link(tree, 'Open card setup →').props.href).toBe('/wallet/cards');
  });

  it('CONTROL-EC653CDCC03F the Cards quick link stands in for Send when there is no one to send to or the reader is not a manager', () => {
    // A manager with siblings is offered Send, not Cards.
    const manager = view();
    expect(allByName(manager, 'Cards', 'a')).toHaveLength(0);
    expect(allByName(manager, 'Send', 'button')).toHaveLength(1);

    resetHookSlots(h.hooks);
    const onlyChild = view({ siblings: [] });
    expect(link(onlyChild, 'Cards').props.href).toBe('/wallet/cards');
    expect(allByName(onlyChild, 'Send', 'button')).toHaveLength(0);

    resetHookSlots(h.hooks);
    const child = view({ canManage: false });
    expect(link(child, 'Cards').props.href).toBe('/wallet/cards');
    expect(allByName(child, 'Send', 'button')).toHaveLength(0);
  });

  it('CONTROL-BE4E1A6D7389 the Edit split link goes to the wallet settings', () => {
    expect(link(view(), 'Edit split →').props.href).toBe('/wallet/settings');
  });

  it('CONTROL-80B3062B9E5A the Manage link on Goals goes to the goals page', () => {
    expect(link(view(), 'Manage →').props.href).toBe('/wallet/goals');
  });

  it('CONTROL-BA5AAB941479 with no goals the empty line offers Create one, which goes to the goals page', () => {
    expect(allByName(view(), 'Create one →', 'a')).toHaveLength(0);

    resetHookSlots(h.hooks);
    const empty = view({ goals: [] });
    expect(has(empty, 'No goals yet.')).toBe(true);
    expect(link(empty, 'Create one →').props.href).toBe('/wallet/goals');
  });

  it('CONTROL-C95A00B633D1 the All activity link goes to the full ledger', () => {
    expect(link(view(), 'All activity →').props.href).toBe('/wallet/activity');
  });
});

describe('the AI money coach', () => {
  const COACHING = { headline: 'Mina saves a third of what comes in', insights: ['Save is ahead of Give'], suggestion: 'Move $5 to the bike goal' };
  const reply = (ok: boolean, body: unknown) => ({ ok, json: async () => body });

  it('CONTROL-D8A23714FAFF the Ask AI Money Coach button asks the coach route for this child, waits disabled, then shows the coaching or reports the refusal', async () => {
    const first = deferred<ReturnType<typeof reply>>();
    fetchMock.mockReturnValueOnce(first.promise);
    const tree = view();
    const ask = byName(tree, /^Ask AI Money Coach/, 'button');
    expect(ask.props.disabled).toBe(false);

    const running = click(ask);
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('/api/ai/wallet/child/cw-mina', { method: 'POST' });
    // In flight: the same button, disabled, saying so.
    const waiting = byName(screen(), /^Thinking…/, 'button');
    expect(waiting.props.disabled).toBe(true);
    expect(allByName(screen(), /^Ask AI Money Coach/, 'button')).toHaveLength(0);

    // A refusal from the route is shown in the route's own words, and the button comes back.
    first.resolve(reply(false, { error: 'Too many coach requests today. Try again tomorrow.' }));
    await running;
    expect(h.toasts.error).toEqual(['Too many coach requests today. Try again tomorrow.']);
    const again = byName(screen(), /^Ask AI Money Coach/, 'button');
    expect(again.props.disabled).toBe(false);

    fetchMock.mockResolvedValueOnce(reply(true, { coaching: COACHING }));
    await click(again);
    const coached = screen();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(has(coached, COACHING.headline)).toBe(true);
    expect(has(coached, 'Save is ahead of Give')).toBe(true);
    expect(has(coached, 'Try this: Move $5 to the bike goal')).toBe(true);
    expect(allByName(coached, /^Ask AI Money Coach/, 'button')).toHaveLength(0);
    expect(h.toasts.error).toHaveLength(1);
  });

  it('CONTROL-7DA42C700806 the Refresh button on the coaching card asks again, waits disabled, and replaces the advice', async () => {
    fetchMock.mockResolvedValueOnce(reply(true, { coaching: COACHING }));
    await click(byName(view(), /^Ask AI Money Coach/, 'button'));
    const refresh = byTitle(screen(), 'Refresh');
    expect(refresh.props.disabled).toBe(false);

    const second = deferred<ReturnType<typeof reply>>();
    fetchMock.mockReturnValueOnce(second.promise);
    const running = click(refresh);
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenLastCalledWith('/api/ai/wallet/child/cw-mina', { method: 'POST' });
    expect(byTitle(screen(), 'Refresh').props.disabled).toBe(true);
    // The advice already on screen stays while the new one is fetched.
    expect(has(screen(), COACHING.headline)).toBe(true);

    second.resolve(reply(true, { coaching: { headline: 'Give is catching up', insights: [], suggestion: '' } }));
    await running;
    const fresh = screen();
    expect(has(fresh, 'Give is catching up')).toBe(true);
    expect(has(fresh, COACHING.headline)).toBe(false);
    expect(byTitle(fresh, 'Refresh').props.disabled).toBe(false);

    // A refresh that fails keeps the advice and says why.
    fetchMock.mockRejectedValueOnce(new Error('Failed to fetch'));
    await click(byTitle(fresh, 'Refresh'));
    expect(h.toasts.error).toEqual(['Network problem — check your connection and try again.']);
    expect(has(screen(), 'Give is catching up')).toBe(true);
  });

  it('CONTROL-ED1970A15B18 the Dismiss button takes the coaching card off the page', async () => {
    fetchMock.mockResolvedValueOnce(reply(true, { coaching: COACHING }));
    await click(byName(view(), /^Ask AI Money Coach/, 'button'));
    const coached = screen();
    expect(has(coached, 'AI Money Coach')).toBe(true);

    await click(byTitle(coached, 'Dismiss'));

    const after = screen();
    expect(has(after, COACHING.headline)).toBe(false);
    expect(has(after, 'AI Money Coach')).toBe(false);
    expect(nodes(after).filter((node) => node.props.title === 'Refresh' || node.props.title === 'Dismiss')).toHaveLength(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('goals and activity', () => {
  it('CONTROL-B7E1AB3DBBD9 reached goals sit under a disclosure whose summary counts them, apart from the active ones', () => {
    const tree = view();
    const details = nodes(tree).filter((node) => node.type === 'details');
    expect(details).toHaveLength(1);
    const inside = details[0].props.children as ReactNode[];
    const summary = nodes(inside).filter((node) => node.type === 'summary');
    expect(summary).toHaveLength(1);
    // The summary is the disclosure's first child, which is what makes it the toggle.
    expect((inside[0] as Node).type).toBe('summary');
    expect(text(summary[0]).trim()).toBe('1 reached goal 🎉');
    expect(has(details[0], 'Roller skates')).toBe(true);
    expect(has(details[0], 'New bike')).toBe(false);
    expect(has(tree, 'New bike')).toBe(true);

    // With nothing reached there is no disclosure at all.
    resetHookSlots(h.hooks);
    expect(nodes(view({ goals: [GOALS[0]] })).filter((node) => node.type === 'details' || node.type === 'summary')).toHaveLength(0);
  });

  it('CONTROL-AF0C9E134306 the Statement button downloads this child\'s listed activity as a CSV file', async () => {
    const anchor = { href: '', download: '', click: vi.fn(), remove: vi.fn() };
    const appended: unknown[] = [];
    vi.stubGlobal('document', {
      createElement: (tag: string) => { expect(tag).toBe('a'); return anchor; },
      body: { appendChild: (node: unknown) => { appended.push(node); } },
    });
    const blobs: Blob[] = [];
    vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => { blobs.push(blob as Blob); return 'blob:statement'; });
    const revoked = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

    const tree = view();
    const statement = byName(tree, "Download this child's statement as CSV", 'button');
    expect(statement.props.type).toBe('button');
    expect(text(statement).trim()).toBe('Statement');

    await click(statement);

    expect(anchor.click).toHaveBeenCalledTimes(1);
    expect(appended).toEqual([anchor]);
    expect(anchor.remove).toHaveBeenCalledTimes(1);
    expect(anchor.href).toBe('blob:statement');
    expect(anchor.download).toBe('bubaly-wallet-statement-2026-10-10.csv');
    expect(revoked).toHaveBeenCalledWith('blob:statement');
    expect(blobs).toHaveLength(1);
    expect(blobs[0].type).toBe('text/csv;charset=utf-8;');
    const lines = (await blobs[0].text()).split('\r\n');
    expect(lines[0]).toBe('Date,Time,Type,Description,Child,Direction,Amount,Status,Balance');
    // Every listed row, newest first, each under this child's name.
    expect(lines.slice(1).map((line) => line.split(',').slice(2).join(','))).toEqual([
      'Top-up,Saturday top-up,Mina,in,5.00,completed,25.00',
      'Top-up,Friday top-up,Mina,in,5.00,completed,20.00',
      'Top-up,Thursday top-up,Mina,in,5.00,completed,15.00',
      'Top-up,Wednesday top-up,Mina,in,5.00,completed,10.00',
      'Top-up,Tuesday top-up,Mina,in,5.00,completed,5.00',
    ]);

    // Nothing to download: no button.
    resetHookSlots(h.hooks);
    const empty = view({ history: [] });
    expect(allByName(empty, "Download this child's statement as CSV")).toHaveLength(0);
    expect(has(empty, 'No transactions yet')).toBe(true);
  });

  it('CONTROL-483FD24B8040 the show-more button under the feed reveals the older days and then folds them away again', async () => {
    const folded = view();
    expect(has(folded, 'Saturday top-up') && has(folded, 'Friday top-up') && has(folded, 'Thursday top-up')).toBe(true);
    expect(has(folded, 'Wednesday top-up') || has(folded, 'Tuesday top-up')).toBe(false);

    const open = await press(folded, 'Show 2 more days');
    expect(has(open, 'Wednesday top-up') && has(open, 'Tuesday top-up')).toBe(true);
    expect(has(open, 'Saturday top-up')).toBe(true);
    expect(allByName(open, 'Show 2 more days', 'button')).toHaveLength(0);

    const closed = await press(open, 'Show less');
    expect(has(closed, 'Wednesday top-up') || has(closed, 'Tuesday top-up')).toBe(false);
    expect(has(closed, 'Thursday top-up')).toBe(true);
    expect(allByName(closed, 'Show 2 more days', 'button')).toHaveLength(1);

    // Three days or fewer fit: there is nothing to unfold.
    resetHookSlots(h.hooks);
    const short = view({ history: HISTORY.slice(0, 3) });
    expect(has(short, 'Thursday top-up')).toBe(true);
    expect(allByName(short, /^Show/, 'button')).toHaveLength(0);
  });
});

describe('asking to spend', () => {
  const opened = () => press(view(), 'Request');

  it('CONTROL-5512E67CF4DD CONTROL-12F658D6C812 the Request quick action opens the request-to-spend dialog for this child, and only that dialog', async () => {
    const closed = view({ canManage: false, siblings: [] });
    expect(dialogTitles(closed)).toEqual([]);
    // Offered to a child as well as a parent.
    const tree = await press(closed, 'Request');
    expect(dialogTitles(tree)).toEqual([REQUEST_TITLE]);
    expect(has(dialog(tree), '$35 available in Spend.')).toBe(true);
    expect(field(dialog(tree), 'What for?').props.value).toBe('');
    expect(field(dialog(tree), 'Amount (USD)').props.value).toBe('');
  });

  it('CONTROL-4711A6E11643 the request-to-spend dialog closes by its own close without asking for anything', async () => {
    const tree = await opened();
    (dialog(tree).props.onClose as () => void)();
    expect(dialogTitles(screen())).toEqual([]);
    expect(actions.requestSpendAction).not.toHaveBeenCalled();
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it('CONTROL-A8B1EC0C05F5 the What for? field takes the reason, which is sent trimmed as the request\'s description', async () => {
    actions.requestSpendAction.mockResolvedValue({ ok: true });
    let tree: ReactNode = await opened();
    const what = field(dialog(tree), 'What for?');
    expect(what.type).toBe('input');
    expect(what.props.maxLength).toBe(120);
    expect(what.props.id).toBe('field');

    tree = type(what, '  Lego set  ');
    expect(field(dialog(tree), 'What for?').props.value).toBe('  Lego set  ');
    tree = type(field(dialog(tree), 'Amount (USD)'), '7');
    await submit(form(tree));

    expect(actions.requestSpendAction).toHaveBeenCalledTimes(1);
    expect(actions.requestSpendAction).toHaveBeenCalledWith({ childWalletId: 'cw-mina', amountCents: 700, description: 'Lego set' });
    // Not held for a parent: the toast says it went through.
    expect(h.toasts.success).toEqual(['Approved — enjoy!']);
    expect(dialogTitles(screen())).toEqual([]);
  });

  it('CONTROL-4932750D2DBA the Amount field of a spend request takes dollars and cents and sends whole cents', async () => {
    actions.requestSpendAction.mockResolvedValue({ ok: true, pendingApproval: true });
    let tree: ReactNode = await opened();
    const amount = field(dialog(tree), 'Amount (USD)');
    expect(amount.props).toMatchObject({ type: 'number', min: '0', step: '0.01', inputMode: 'decimal', id: 'field' });

    tree = type(amount, '19.99');
    expect(field(dialog(tree), 'Amount (USD)').props.value).toBe('19.99');
    tree = type(field(dialog(tree), 'What for?'), 'Comics');
    await submit(form(tree));

    expect(actions.requestSpendAction).toHaveBeenCalledWith({ childWalletId: 'cw-mina', amountCents: 1999, description: 'Comics' });
  });

  it('CONTROL-16C2B6F2145C each quick-amount button of a spend request fills the Amount field with that many dollars', async () => {
    actions.requestSpendAction.mockResolvedValue({ ok: true });
    let tree: ReactNode = await opened();
    await click(quickButtons(tree)[0]);
    expect(field(dialog(screen()), 'Amount (USD)').props.value).toBe('5');
    await click(quickButtons(screen())[1]);
    expect(field(dialog(screen()), 'Amount (USD)').props.value).toBe('10');
    await click(quickButtons(screen())[3]);
    expect(field(dialog(screen()), 'Amount (USD)').props.value).toBe('50');
    await click(quickButtons(screen())[2]);
    tree = screen();
    expect(field(dialog(tree), 'Amount (USD)').props.value).toBe('20');
    // Filling the amount does not submit.
    expect(actions.requestSpendAction).not.toHaveBeenCalled();

    tree = type(field(dialog(tree), 'What for?'), 'Skate wheels');
    await submit(form(tree));
    expect(actions.requestSpendAction).toHaveBeenCalledWith({ childWalletId: 'cw-mina', amountCents: 2000, description: 'Skate wheels' });
  });

  it('CONTROL-D863D70001A9 the spend request form refuses a missing amount or reason, and keeps the dialog open with the server\'s words when the request is refused', async () => {
    let tree: ReactNode = await opened();
    await submit(form(tree));
    expect(h.toasts.error).toEqual([AMOUNT_ERROR]);

    tree = type(field(dialog(tree), 'Amount (USD)'), '-3');
    await submit(form(tree));
    expect(h.toasts.error).toEqual([AMOUNT_ERROR, AMOUNT_ERROR]);

    tree = type(field(dialog(tree), 'Amount (USD)'), '40');
    tree = type(field(dialog(tree), 'What for?'), '   ');
    await submit(form(tree));
    expect(h.toasts.error).toEqual([AMOUNT_ERROR, AMOUNT_ERROR, 'What is it for?']);
    expect(actions.requestSpendAction).not.toHaveBeenCalled();

    actions.requestSpendAction.mockResolvedValue({ ok: false, error: 'Only $35.00 available in Spend.' });
    tree = type(field(dialog(tree), 'What for?'), 'Headphones');
    await submit(form(tree));
    expect(actions.requestSpendAction).toHaveBeenCalledWith({ childWalletId: 'cw-mina', amountCents: 4000, description: 'Headphones' });
    expect(h.toasts.error[3]).toBe('Only $35.00 available in Spend.');
    expect(h.toasts.success).toEqual([]);
    expect(router.refresh).not.toHaveBeenCalled();
    // Still open, with what was typed, and ready to send again.
    const after = screen();
    expect(dialogTitles(after)).toEqual([REQUEST_TITLE]);
    expect(field(dialog(after), 'What for?').props.value).toBe('Headphones');
    expect(field(dialog(after), 'Amount (USD)').props.value).toBe('40');
    expect(submitButton(after, 'Request').props.disabled).toBe(false);
  });

  it('CONTROL-FB2B12FE107C the Request submit button sends the request, waits disabled, then says a parent will approve it, closes and re-reads the page', async () => {
    const answer = deferred<{ ok: boolean; pendingApproval?: boolean }>();
    actions.requestSpendAction.mockReturnValue(answer.promise);
    let tree: ReactNode = await opened();
    tree = type(field(dialog(tree), 'What for?'), 'Cinema');
    tree = type(field(dialog(tree), 'Amount (USD)'), '12.5');
    const send = submitButton(tree, 'Request');
    expect(send.props.disabled).toBe(false);

    const running = submit(form(tree));
    await settle();
    const waiting = submitButton(screen(), 'Request');
    expect(waiting.props.disabled).toBe(true);
    expect(waiting.props['data-loading']).toBe(true);
    expect(dialogTitles(screen())).toEqual([REQUEST_TITLE]);

    answer.resolve({ ok: true, pendingApproval: true });
    await running;
    expect(actions.requestSpendAction).toHaveBeenCalledTimes(1);
    expect(actions.requestSpendAction).toHaveBeenCalledWith({ childWalletId: 'cw-mina', amountCents: 1250, description: 'Cinema' });
    expect(h.toasts.success).toEqual(['Sent to a parent for approval']);
    expect(h.toasts.error).toEqual([]);
    expect(dialogTitles(screen())).toEqual([]);
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it('CONTROL-A9F136BDD9EF the Cancel button of a spend request closes the dialog and asks for nothing', async () => {
    let tree: ReactNode = await opened();
    tree = type(field(dialog(tree), 'What for?'), 'Never mind');
    tree = type(field(dialog(tree), 'Amount (USD)'), '9');
    const cancel = byName(dialog(tree), 'Cancel', 'button');
    expect(cancel.props.type).toBe('button');

    await click(cancel);

    expect(dialogTitles(screen())).toEqual([]);
    expect(actions.requestSpendAction).not.toHaveBeenCalled();
    expect(router.refresh).not.toHaveBeenCalled();
    expect(h.toasts).toEqual({ success: [], error: [] });
  });
});

describe('sending to a sibling', () => {
  const opened = () => press(view(), 'Send');
  const recipient = (tree: ReactNode) => {
    const selects = nodes(dialog(tree)).filter((node) => node.type === 'select');
    expect(selects).toHaveLength(1);
    return selects[0];
  };

  it('CONTROL-0D0492727D53 CONTROL-843B42F138CD the Send quick action is a manager\'s, and opens the send dialog from this child, and only that dialog', async () => {
    resetHookSlots(h.hooks);
    expect(allByName(view({ canManage: false }), 'Send', 'button')).toHaveLength(0);
    resetHookSlots(h.hooks);
    expect(allByName(view({ siblings: [] }), 'Send', 'button')).toHaveLength(0);

    resetHookSlots(h.hooks);
    const tree = await opened();
    expect(dialogTitles(tree)).toEqual([SEND_TITLE]);
    expect(has(dialog(tree), "$35 available in Mina's Spend bucket.")).toBe(true);
    expect(field(dialog(tree), 'Amount (USD)').props.value).toBe('');
    expect(field(dialog(tree), 'Note (optional)').props.value).toBe('');
  });

  it('CONTROL-9A133A49CD8E the send dialog closes by its own close without moving money', async () => {
    const tree = await opened();
    (dialog(tree).props.onClose as () => void)();
    expect(dialogTitles(screen())).toEqual([]);
    expect(actions.sendMoneyAction).not.toHaveBeenCalled();
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it('CONTROL-25E9856C0392 the recipient select lists the other children and sends to the one picked', async () => {
    actions.sendMoneyAction.mockResolvedValue({ ok: true });
    let tree: ReactNode = await opened();
    const to = recipient(tree);
    expect(to.props.id).toBe('field');
    const options = nodes(to.props.children as ReactNode).filter((node) => node.type === 'option');
    expect(options.map((node) => [node.props.value, text(node)])).toEqual([['cw-ben', 'Ben'], ['cw-cy', 'Cy']]);
    // The first sibling until another is picked; never the child the money leaves.
    expect(to.props.value).toBe('cw-ben');

    tree = type(to, 'cw-cy');
    expect(recipient(tree).props.value).toBe('cw-cy');
    tree = type(field(dialog(tree), 'Amount (USD)'), '3');
    await submit(form(tree));

    expect(actions.sendMoneyAction).toHaveBeenCalledWith({ fromChildWalletId: 'cw-mina', toChildWalletId: 'cw-cy', amountCents: 300, note: undefined });
  });

  it('CONTROL-7278A583C7C9 the Amount field of a send takes dollars and cents and sends whole cents to the first sibling by default', async () => {
    actions.sendMoneyAction.mockResolvedValue({ ok: true });
    let tree: ReactNode = await opened();
    const amount = field(dialog(tree), 'Amount (USD)');
    expect(amount.props).toMatchObject({ type: 'number', min: '0', step: '0.01', inputMode: 'decimal', id: 'field' });

    tree = type(amount, '8.05');
    expect(field(dialog(tree), 'Amount (USD)').props.value).toBe('8.05');
    await submit(form(tree));

    expect(actions.sendMoneyAction).toHaveBeenCalledTimes(1);
    // No note typed: none sent.
    expect(actions.sendMoneyAction).toHaveBeenCalledWith({ fromChildWalletId: 'cw-mina', toChildWalletId: 'cw-ben', amountCents: 805, note: undefined });
  });

  it('CONTROL-F73DAF284684 the Note field of a send goes along trimmed', async () => {
    actions.sendMoneyAction.mockResolvedValue({ ok: true });
    let tree: ReactNode = await opened();
    const note = field(dialog(tree), 'Note (optional)');
    expect(note.type).toBe('input');
    expect(note.props.maxLength).toBe(120);
    expect(note.props.id).toBe('field');

    tree = type(note, '  Happy birthday  ');
    expect(field(dialog(tree), 'Note (optional)').props.value).toBe('  Happy birthday  ');
    tree = type(field(dialog(tree), 'Amount (USD)'), '15');
    await submit(form(tree));

    expect(actions.sendMoneyAction).toHaveBeenCalledWith({ fromChildWalletId: 'cw-mina', toChildWalletId: 'cw-ben', amountCents: 1500, note: 'Happy birthday' });
  });

  it('CONTROL-DE56B0603CB9 the send form refuses a missing amount, and keeps the dialog open with the server\'s words when the transfer is refused', async () => {
    let tree: ReactNode = await opened();
    await submit(form(tree));
    tree = type(field(dialog(tree), 'Amount (USD)'), '0');
    await submit(form(tree));
    expect(h.toasts.error).toEqual([AMOUNT_ERROR, AMOUNT_ERROR]);
    expect(actions.sendMoneyAction).not.toHaveBeenCalled();

    actions.sendMoneyAction.mockResolvedValue({ ok: false, error: 'Only $35.00 is available to send.' });
    tree = type(field(dialog(tree), 'Amount (USD)'), '60');
    await submit(form(tree));
    expect(actions.sendMoneyAction).toHaveBeenCalledWith({ fromChildWalletId: 'cw-mina', toChildWalletId: 'cw-ben', amountCents: 6000, note: undefined });
    expect(h.toasts.error[2]).toBe('Only $35.00 is available to send.');
    expect(h.toasts.success).toEqual([]);
    expect(router.refresh).not.toHaveBeenCalled();
    const after = screen();
    expect(dialogTitles(after)).toEqual([SEND_TITLE]);
    expect(field(dialog(after), 'Amount (USD)').props.value).toBe('60');
    expect(submitButton(after, 'Send').props.disabled).toBe(false);
  });

  it('CONTROL-EEB731B82BE3 the Send submit button moves the money, waits disabled, then says it was sent, closes and re-reads the page', async () => {
    const answer = deferred<{ ok: boolean }>();
    actions.sendMoneyAction.mockReturnValue(answer.promise);
    let tree: ReactNode = await opened();
    tree = type(recipient(tree), 'cw-cy');
    tree = type(field(dialog(tree), 'Amount (USD)'), '4.5');
    tree = type(field(dialog(tree), 'Note (optional)'), 'Bus fare');
    expect(submitButton(tree, 'Send').props.disabled).toBe(false);

    const running = submit(form(tree));
    await settle();
    const waiting = submitButton(screen(), 'Send');
    expect(waiting.props.disabled).toBe(true);
    expect(waiting.props['data-loading']).toBe(true);

    answer.resolve({ ok: true });
    await running;
    expect(actions.sendMoneyAction).toHaveBeenCalledTimes(1);
    expect(actions.sendMoneyAction).toHaveBeenCalledWith({ fromChildWalletId: 'cw-mina', toChildWalletId: 'cw-cy', amountCents: 450, note: 'Bus fare' });
    expect(h.toasts.success).toEqual(['Money sent']);
    expect(dialogTitles(screen())).toEqual([]);
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it('CONTROL-8441E4D5A72C the Cancel button of a send closes the dialog and moves nothing', async () => {
    let tree: ReactNode = await opened();
    tree = type(field(dialog(tree), 'Amount (USD)'), '25');
    const cancel = byName(dialog(tree), 'Cancel', 'button');
    expect(cancel.props.type).toBe('button');

    await click(cancel);

    expect(dialogTitles(screen())).toEqual([]);
    expect(actions.sendMoneyAction).not.toHaveBeenCalled();
    expect(router.refresh).not.toHaveBeenCalled();
    expect(h.toasts).toEqual({ success: [], error: [] });
  });
});

describe('adding funds', () => {
  const opened = () => press(view(), 'Add funds');

  it('CONTROL-281B4E2C7553 CONTROL-CDEA8C1A6B03 the Add funds quick action is a manager\'s, and opens the add-funds dialog for this child, and only that dialog', async () => {
    expect(allByName(view({ canManage: false }), 'Add funds', 'button')).toHaveLength(0);

    resetHookSlots(h.hooks);
    const tree = await opened();
    expect(dialogTitles(tree)).toEqual([ADD_TITLE]);
    expect(has(dialog(tree), "Split across Mina's buckets: 40% Spend, 30% Save, 10% Give, 20% Invest.")).toBe(true);
    expect(field(dialog(tree), 'Amount (USD)').props.value).toBe('');
  });

  it('CONTROL-4D518CCA6E60 the add-funds dialog closes by its own close without adding anything', async () => {
    const tree = await opened();
    (dialog(tree).props.onClose as () => void)();
    expect(dialogTitles(screen())).toEqual([]);
    expect(actions.addFundsAction).not.toHaveBeenCalled();
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it('CONTROL-600F7A44CF1F the Amount field of add funds takes dollars and cents and adds whole cents', async () => {
    actions.addFundsAction.mockResolvedValue({ ok: true });
    let tree: ReactNode = await opened();
    const amount = field(dialog(tree), 'Amount (USD)');
    expect(amount.props).toMatchObject({ type: 'number', min: '0', step: '0.01', inputMode: 'decimal', id: 'field' });

    tree = type(amount, '12.34');
    expect(field(dialog(tree), 'Amount (USD)').props.value).toBe('12.34');
    await submit(form(tree));

    expect(actions.addFundsAction).toHaveBeenCalledTimes(1);
    expect(actions.addFundsAction).toHaveBeenCalledWith({ childWalletId: 'cw-mina', amountCents: 1234 });
  });

  it('CONTROL-43B3A0EADD75 each quick-amount button of add funds fills the Amount field with that many dollars', async () => {
    actions.addFundsAction.mockResolvedValue({ ok: true });
    const tree = await opened();
    await click(quickButtons(tree)[1]);
    expect(field(dialog(screen()), 'Amount (USD)').props.value).toBe('10');
    await click(quickButtons(screen())[2]);
    expect(field(dialog(screen()), 'Amount (USD)').props.value).toBe('20');
    await click(quickButtons(screen())[0]);
    expect(field(dialog(screen()), 'Amount (USD)').props.value).toBe('5');
    await click(quickButtons(screen())[3]);
    expect(field(dialog(screen()), 'Amount (USD)').props.value).toBe('50');
    expect(actions.addFundsAction).not.toHaveBeenCalled();

    await submit(form(screen()));
    expect(actions.addFundsAction).toHaveBeenCalledWith({ childWalletId: 'cw-mina', amountCents: 5000 });
    expect(h.toasts.success).toEqual(['Added $50 to Mina']);
  });

  it('CONTROL-310EB4309229 the add-funds form refuses a missing amount, and keeps the dialog open with the server\'s words when the top-up is refused', async () => {
    let tree: ReactNode = await opened();
    await submit(form(tree));
    tree = type(field(dialog(tree), 'Amount (USD)'), '-1');
    await submit(form(tree));
    expect(h.toasts.error).toEqual([AMOUNT_ERROR, AMOUNT_ERROR]);
    expect(actions.addFundsAction).not.toHaveBeenCalled();

    actions.addFundsAction.mockResolvedValue({ ok: false, error: 'A household policy blocks this.' });
    tree = type(field(dialog(tree), 'Amount (USD)'), '75');
    await submit(form(tree));
    expect(actions.addFundsAction).toHaveBeenCalledWith({ childWalletId: 'cw-mina', amountCents: 7500 });
    expect(h.toasts.error[2]).toBe('A household policy blocks this.');
    expect(h.toasts.success).toEqual([]);
    expect(router.refresh).not.toHaveBeenCalled();
    const after = screen();
    expect(dialogTitles(after)).toEqual([ADD_TITLE]);
    expect(field(dialog(after), 'Amount (USD)').props.value).toBe('75');
    expect(submitButton(after, 'Add funds').props.disabled).toBe(false);
  });

  it('CONTROL-719171619AB9 the Add funds submit button adds the money, waits disabled, then says how much went to whom, closes and re-reads the page', async () => {
    const answer = deferred<{ ok: boolean }>();
    actions.addFundsAction.mockReturnValue(answer.promise);
    let tree: ReactNode = await opened();
    tree = type(field(dialog(tree), 'Amount (USD)'), '33.33');
    expect(submitButton(tree, 'Add funds').props.disabled).toBe(false);

    const running = submit(form(tree));
    await settle();
    const waiting = submitButton(screen(), 'Add funds');
    expect(waiting.props.disabled).toBe(true);
    expect(waiting.props['data-loading']).toBe(true);

    answer.resolve({ ok: true });
    await running;
    expect(actions.addFundsAction).toHaveBeenCalledTimes(1);
    expect(actions.addFundsAction).toHaveBeenCalledWith({ childWalletId: 'cw-mina', amountCents: 3333 });
    expect(h.toasts.success).toEqual(['Added $33.33 to Mina']);
    expect(dialogTitles(screen())).toEqual([]);
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it('CONTROL-CC5064DD2746 the Cancel button of add funds closes the dialog and adds nothing', async () => {
    let tree: ReactNode = await opened();
    tree = type(field(dialog(tree), 'Amount (USD)'), '99');
    const cancel = byName(dialog(tree), 'Cancel', 'button');
    expect(cancel.props.type).toBe('button');

    await click(cancel);

    expect(dialogTitles(screen())).toEqual([]);
    expect(actions.addFundsAction).not.toHaveBeenCalled();
    expect(router.refresh).not.toHaveBeenCalled();
    expect(h.toasts).toEqual({ success: [], error: [] });
  });
});

describe('asking for more allowance', () => {
  const opened = () => press(view(), 'Ask for more allowance');

  it('CONTROL-C90A58CB67E8 CONTROL-2D148D090D60 the Ask for more allowance button opens the allowance request dialog for this child, and only that dialog', async () => {
    // Offered to a child as well as a parent.
    const tree = await press(view({ canManage: false, siblings: [] }), 'Ask for more allowance');
    expect(dialogTitles(tree)).toEqual([ALLOWANCE_TITLE]);
    expect(has(dialog(tree), 'A parent will see your request and can add funds directly to your wallet.')).toBe(true);
    expect(field(dialog(tree), 'Amount (USD)').props.value).toBe('');
    expect(field(dialog(tree), 'Reason (optional)').props.value).toBe('');
  });

  it('CONTROL-37007AF70961 the allowance request dialog closes by its own close without asking for anything', async () => {
    const tree = await opened();
    (dialog(tree).props.onClose as () => void)();
    expect(dialogTitles(screen())).toEqual([]);
    expect(actions.requestAllowanceAction).not.toHaveBeenCalled();
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it('CONTROL-DF4D54437E85 the Amount field of an allowance request takes dollars and cents and asks for whole cents', async () => {
    actions.requestAllowanceAction.mockResolvedValue({ ok: true });
    let tree: ReactNode = await opened();
    const amount = field(dialog(tree), 'Amount (USD)');
    expect(amount.props).toMatchObject({ type: 'number', min: '0', step: '0.01', inputMode: 'decimal', id: 'field' });

    tree = type(amount, '6.75');
    expect(field(dialog(tree), 'Amount (USD)').props.value).toBe('6.75');
    await submit(form(tree));

    expect(actions.requestAllowanceAction).toHaveBeenCalledTimes(1);
    // No reason typed: none sent.
    expect(actions.requestAllowanceAction).toHaveBeenCalledWith({ childWalletId: 'cw-mina', amountCents: 675, reason: undefined });
  });

  it('CONTROL-B8B868A3C545 each quick-amount button of an allowance request fills the Amount field with that many dollars', async () => {
    actions.requestAllowanceAction.mockResolvedValue({ ok: true });
    const tree = await opened();
    await click(quickButtons(tree)[3]);
    expect(field(dialog(screen()), 'Amount (USD)').props.value).toBe('50');
    await click(quickButtons(screen())[2]);
    expect(field(dialog(screen()), 'Amount (USD)').props.value).toBe('20');
    await click(quickButtons(screen())[0]);
    expect(field(dialog(screen()), 'Amount (USD)').props.value).toBe('5');
    await click(quickButtons(screen())[1]);
    expect(field(dialog(screen()), 'Amount (USD)').props.value).toBe('10');
    expect(actions.requestAllowanceAction).not.toHaveBeenCalled();

    await submit(form(screen()));
    expect(actions.requestAllowanceAction).toHaveBeenCalledWith({ childWalletId: 'cw-mina', amountCents: 1000, reason: undefined });
  });

  it('CONTROL-19C3285E5C3D the Reason field of an allowance request goes along trimmed', async () => {
    actions.requestAllowanceAction.mockResolvedValue({ ok: true });
    let tree: ReactNode = await opened();
    const reason = field(dialog(tree), 'Reason (optional)');
    expect(reason.type).toBe('input');
    expect(reason.props.maxLength).toBe(120);
    expect(reason.props.id).toBe('field');

    tree = type(reason, '  Washed the car  ');
    expect(field(dialog(tree), 'Reason (optional)').props.value).toBe('  Washed the car  ');
    tree = type(field(dialog(tree), 'Amount (USD)'), '11');
    await submit(form(tree));

    expect(actions.requestAllowanceAction).toHaveBeenCalledWith({ childWalletId: 'cw-mina', amountCents: 1100, reason: 'Washed the car' });
  });

  it('CONTROL-48C7C7226F84 the allowance request form refuses a missing amount, and keeps the dialog open with the server\'s words when the request is refused', async () => {
    let tree: ReactNode = await opened();
    await submit(form(tree));
    tree = type(field(dialog(tree), 'Amount (USD)'), 'abc');
    await submit(form(tree));
    expect(h.toasts.error).toEqual([AMOUNT_ERROR, AMOUNT_ERROR]);
    expect(actions.requestAllowanceAction).not.toHaveBeenCalled();

    actions.requestAllowanceAction.mockResolvedValue({ ok: false, error: 'Not authorized.' });
    tree = type(field(dialog(tree), 'Amount (USD)'), '30');
    tree = type(field(dialog(tree), 'Reason (optional)'), 'School trip');
    await submit(form(tree));
    expect(actions.requestAllowanceAction).toHaveBeenCalledWith({ childWalletId: 'cw-mina', amountCents: 3000, reason: 'School trip' });
    expect(h.toasts.error[2]).toBe('Not authorized.');
    expect(h.toasts.success).toEqual([]);
    expect(router.refresh).not.toHaveBeenCalled();
    const after = screen();
    expect(dialogTitles(after)).toEqual([ALLOWANCE_TITLE]);
    expect(field(dialog(after), 'Amount (USD)').props.value).toBe('30');
    expect(field(dialog(after), 'Reason (optional)').props.value).toBe('School trip');
    expect(submitButton(after, 'Send request').props.disabled).toBe(false);
  });

  it('CONTROL-792580D95134 the Send request submit button raises the request, waits disabled, then says a parent has it, closes and re-reads the page', async () => {
    const answer = deferred<{ ok: boolean }>();
    actions.requestAllowanceAction.mockReturnValue(answer.promise);
    let tree: ReactNode = await opened();
    tree = type(field(dialog(tree), 'Amount (USD)'), '2.5');
    tree = type(field(dialog(tree), 'Reason (optional)'), 'Extra chores');
    expect(submitButton(tree, 'Send request').props.disabled).toBe(false);

    const running = submit(form(tree));
    await settle();
    const waiting = submitButton(screen(), 'Send request');
    expect(waiting.props.disabled).toBe(true);
    expect(waiting.props['data-loading']).toBe(true);

    answer.resolve({ ok: true });
    await running;
    expect(actions.requestAllowanceAction).toHaveBeenCalledTimes(1);
    expect(actions.requestAllowanceAction).toHaveBeenCalledWith({ childWalletId: 'cw-mina', amountCents: 250, reason: 'Extra chores' });
    expect(h.toasts.success).toEqual(['Request sent to a parent']);
    expect(dialogTitles(screen())).toEqual([]);
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it('CONTROL-B8A4D47AE656 the Cancel button of an allowance request closes the dialog and asks for nothing', async () => {
    let tree: ReactNode = await opened();
    tree = type(field(dialog(tree), 'Amount (USD)'), '45');
    const cancel = byName(dialog(tree), 'Cancel', 'button');
    expect(cancel.props.type).toBe('button');

    await click(cancel);

    expect(dialogTitles(screen())).toEqual([]);
    expect(actions.requestAllowanceAction).not.toHaveBeenCalled();
    expect(router.refresh).not.toHaveBeenCalled();
    expect(h.toasts).toEqual({ success: [], error: [] });
  });
});
