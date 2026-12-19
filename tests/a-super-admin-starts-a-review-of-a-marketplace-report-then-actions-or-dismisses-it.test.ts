// components/admin/report-moderation.tsx — the moderation controls under one
// marketplace safety report on /admin/marketplace/reports (super-admin only:
// both server actions are gated by superAdminGate). An open report offers
// "Start review"; an open or reviewing report takes an optional resolution
// note, a "withdraw the listing" tick (on by default), and "Action" or
// "Dismiss". A resolved report shows only its outcome.
//
// The REAL ReportModeration, rendered with tests/helpers/module-harness.tsx.
// Only module boundaries are replaced: the two server actions, the locale
// provider (the real en-US catalogue) and React's hooks (slots). useTransition
// is modelled the way React 19 runs an async action: pending from the click
// until the action settles, and a rejection escapes the transition.
import { createElement } from 'react';
import { Loader2, ShieldX } from 'lucide-react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { byName, click, has, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const actions = vi.hoisted(() => ({
  startReviewAction: vi.fn<(id: string) => Promise<{ ok: boolean; error?: string }>>(),
  resolveReportAction: vi.fn<(input: { id: string; status: 'actioned' | 'dismissed'; resolution?: string; withdrawListing?: boolean }) => Promise<{ ok: boolean; error?: string }>>(),
}));
const asked = vi.hoisted(() => [] as { title: string; body?: string; confirmLabel?: string }[]);

vi.mock('react', async (original) => {
  const react = (await import('./helpers/hook-slots')).withHookSlots(await original<typeof import('react')>(), h.hooks);
  return {
    ...react,
    useTransition: () => {
      const [pending, setPending] = react.useState(false);
      return [pending, (run: () => unknown) => {
        setPending(true);
        return Promise.resolve(run()).finally(() => setPending(false));
      }];
    },
  };
});
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/confirm', () => ({
  useConfirm: () => async (request: { title: string; body?: string; confirmLabel?: string }) => {
    asked.push(request);
    return h.confirmAnswer;
  },
}));
vi.mock('@/app/(app)/admin/marketplace/reports/actions', () => actions);

const { ReportModeration } = await import('@/components/admin/report-moderation');

const REPORT = 'report-7f3a';
const screen = (status: string) => render(h.hooks, createElement(ReportModeration, { id: REPORT, status }));

const buttons = (tree: ReturnType<typeof screen>) => nodes(tree).filter((node) => node.type === 'button');
const noteField = (tree: ReturnType<typeof screen>): Node => {
  const fields = nodes(tree).filter((node) => node.type === 'textarea');
  expect(fields).toHaveLength(1);
  return fields[0];
};
const withdrawLabel = (tree: ReturnType<typeof screen>): Node => {
  const labels = nodes(tree).filter((node) => node.type === 'label');
  expect(labels).toHaveLength(1);
  expect(text(labels[0])).toContain('Withdraw the listing when actioning');
  return labels[0];
};
const withdrawBox = (tree: ReturnType<typeof screen>): Node => {
  const boxes = nodes(withdrawLabel(tree)).filter((node) => node.type === 'input');
  expect(boxes).toHaveLength(1);
  expect(boxes[0].props.type).toBe('checkbox');
  return boxes[0];
};
const type = (field: Node, value: string) =>
  (field.props.onChange as (event: { target: { value: string } }) => void)({ target: { value } });
const tick = (box: Node, checked: boolean) =>
  (box.props.onChange as (event: { target: { checked: boolean } }) => void)({ target: { checked } });

beforeEach(() => {
  resetHookSlots(h.hooks);
  actions.startReviewAction.mockReset().mockResolvedValue({ ok: true });
  actions.resolveReportAction.mockReset().mockResolvedValue({ ok: true });
  asked.length = 0;
  h.confirmAnswer = true;
});

describe('moderating one marketplace report', () => {
  it('a resolved report shows its outcome and offers no controls', () => {
    for (const status of ['actioned', 'dismissed'] as const) {
      resetHookSlots(h.hooks);
      const tree = screen(status);
      expect(text(tree)).toBe(`Resolved (${status})`);
      expect(buttons(tree)).toHaveLength(0);
      expect(nodes(tree).filter((node) => node.type === 'textarea' || node.type === 'input')).toHaveLength(0);
    }
  });

  it('CONTROL-AEFC98047593 Start review claims an open report and says it is done', async () => {
    let tree = screen('open');
    const start = byName(tree, 'Start review', 'button');
    expect(buttons(tree)[0]).toBe(start);
    expect(start.props.disabled).toBe(false);

    await click(start);
    expect(actions.startReviewAction).toHaveBeenCalledTimes(1);
    expect(actions.startReviewAction).toHaveBeenCalledWith(REPORT);
    expect(actions.resolveReportAction).not.toHaveBeenCalled();
    tree = screen('open');
    expect(has(tree, 'Done.')).toBe(true);

    // The action revalidates the reports page; the row comes back 'reviewing'
    // and the claim button is gone while the resolve controls stay.
    tree = screen('reviewing');
    expect(buttons(tree).map((button) => text(button).trim())).toEqual(['Action', 'Dismiss']);
  });

  it('CONTROL-AEFC98047593 Start review shows the server refusal when the report was already claimed', async () => {
    actions.startReviewAction.mockResolvedValue({ ok: false, error: 'Report not found or already in review.' });
    let tree = screen('open');
    await click(byName(tree, 'Start review', 'button'));
    tree = screen('open');
    expect(has(tree, 'Report not found or already in review.')).toBe(true);
    expect(has(tree, 'Done.')).toBe(false);
    expect(byName(tree, 'Start review', 'button').props.disabled).toBe(false);
  });

  it('CONTROL-3AE0B02D1DCE the resolution note is named by its prompt and what is typed is sent with the resolution', async () => {
    let tree = screen('reviewing');
    const note = noteField(tree);
    expect(note.props.placeholder).toBe('Resolution note (optional)');
    expect(note.props.value).toBe('');

    type(note, 'Counterfeit goods, seller warned');
    tree = screen('reviewing');
    expect(noteField(tree).props.value).toBe('Counterfeit goods, seller warned');

    await click(byName(tree, 'Dismiss', 'button'));
    expect(actions.resolveReportAction).toHaveBeenCalledWith({ id: REPORT, status: 'dismissed', resolution: 'Counterfeit goods, seller warned' });
  });

  it('CONTROL-4CB5C5253934 CONTROL-6C3903C29416 the withdraw tick is labelled, on by default, and unticking it keeps the listing up when actioning', async () => {
    let tree = screen('reviewing');
    const box = withdrawBox(tree);
    expect(box.props.checked).toBe(true);

    tick(box, false);
    tree = screen('reviewing');
    expect(withdrawBox(tree).props.checked).toBe(false);

    await click(byName(tree, 'Action', 'button'));
    expect(actions.resolveReportAction).toHaveBeenCalledTimes(1);
    expect(actions.resolveReportAction).toHaveBeenCalledWith({ id: REPORT, status: 'actioned', resolution: '', withdrawListing: false });

    // Ticking it again is honoured too.
    resetHookSlots(h.hooks);
    actions.resolveReportAction.mockClear();
    tree = screen('reviewing');
    tick(withdrawBox(tree), false);
    tree = screen('reviewing');
    tick(withdrawBox(tree), true);
    tree = screen('reviewing');
    expect(withdrawBox(tree).props.checked).toBe(true);
    await click(byName(tree, 'Action', 'button'));
    expect(actions.resolveReportAction).toHaveBeenCalledWith({ id: REPORT, status: 'actioned', resolution: '', withdrawListing: true });
  });

  it('CONTROL-86E4FEE1D9F1 Action resolves the report as actioned with the note and the withdrawal, and says it is done', async () => {
    let tree = screen('open');
    type(noteField(tree), 'Listing is a scam');
    tree = screen('open');
    const action = byName(tree, 'Action', 'button');
    expect(nodes(action).some((node) => node.type === ShieldX)).toBe(true);

    await click(action);
    expect(actions.resolveReportAction).toHaveBeenCalledTimes(1);
    expect(actions.resolveReportAction).toHaveBeenCalledWith({ id: REPORT, status: 'actioned', resolution: 'Listing is a scam', withdrawListing: true });
    expect(actions.startReviewAction).not.toHaveBeenCalled();
    tree = screen('open');
    expect(has(tree, 'Done.')).toBe(true);
  });

  it('CONTROL-86E4FEE1D9F1 Action disables every control and spins while the resolution is in flight', async () => {
    let finish!: (value: { ok: boolean }) => void;
    actions.resolveReportAction.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    let tree = screen('open');
    const running = (byName(tree, 'Action', 'button').props.onClick as () => Promise<unknown>)();
    await new Promise((resolve) => setTimeout(resolve, 0));

    tree = screen('open');
    expect(buttons(tree).map((button) => button.props.disabled)).toEqual([true, true, true]);
    expect(nodes(byName(tree, 'Action', 'button')).some((node) => node.type === Loader2)).toBe(true);

    finish({ ok: true });
    await running;
    tree = screen('open');
    expect(buttons(tree).map((button) => button.props.disabled)).toEqual([false, false, false]);
    expect(nodes(byName(tree, 'Action', 'button')).some((node) => node.type === Loader2)).toBe(false);
    expect(has(tree, 'Done.')).toBe(true);
  });

  it('CONTROL-86E4FEE1D9F1 Action shows the server error when the withdrawal is refused', async () => {
    actions.resolveReportAction.mockResolvedValue({ ok: false, error: 'Could not withdraw the reported listing.' });
    let tree = screen('reviewing');
    await click(byName(tree, 'Action', 'button'));
    tree = screen('reviewing');
    expect(has(tree, 'Could not withdraw the reported listing.')).toBe(true);
    expect(has(tree, 'Done.')).toBe(false);
  });

  it('CONTROL-8890E61C11C0 Dismiss closes the report as dismissed with the note and never withdraws the listing', async () => {
    let tree = screen('reviewing');
    expect(withdrawBox(tree).props.checked).toBe(true);
    type(noteField(tree), 'Not a policy breach');
    tree = screen('reviewing');

    await click(byName(tree, 'Dismiss', 'button'));
    expect(actions.resolveReportAction).toHaveBeenCalledTimes(1);
    const [input] = actions.resolveReportAction.mock.calls[0];
    expect(input).toEqual({ id: REPORT, status: 'dismissed', resolution: 'Not a policy breach' });
    expect('withdrawListing' in input).toBe(false);
    tree = screen('reviewing');
    expect(has(tree, 'Done.')).toBe(true);
  });

  it('CONTROL-8890E61C11C0 Dismiss shows the server error when the report was resolved elsewhere', async () => {
    actions.resolveReportAction.mockResolvedValue({ ok: false, error: 'Report not found or already resolved.' });
    let tree = screen('open');
    await click(byName(tree, 'Dismiss', 'button'));
    tree = screen('open');
    expect(has(tree, 'Report not found or already resolved.')).toBe(true);
    expect(byName(tree, 'Dismiss', 'button').props.disabled).toBe(false);
  });
  it('CONTROL-86E4FEE1D9F1 Action asks before withdrawing the listing, and a cancel sends nothing', async () => {
    h.confirmAnswer = false;
    let tree = screen('reviewing');
    expect(withdrawBox(tree).props.checked).toBe(true);
    await click(byName(tree, 'Action', 'button'));
    expect(asked).toEqual([{
      title: 'Withdraw this listing and close the report?',
      body: 'The listing comes off the marketplace and the report is marked actioned. A closed report can’t be reopened.',
      confirmLabel: 'Withdraw and close',
    }]);
    expect(actions.resolveReportAction).not.toHaveBeenCalled();
    tree = screen('reviewing');
    expect(has(tree, 'Done.')).toBe(false);
    expect(byName(tree, 'Action', 'button').props.disabled).toBe(false);

    h.confirmAnswer = true;
    await click(byName(tree, 'Action', 'button'));
    expect(asked).toHaveLength(2);
    expect(actions.resolveReportAction).toHaveBeenCalledWith({ id: REPORT, status: 'actioned', resolution: '', withdrawListing: true });
    tree = screen('reviewing');
    expect(has(tree, 'Done.')).toBe(true);
  });

  it('CONTROL-86E4FEE1D9F1 Action with the withdraw tick off does not ask, since the listing stays up', async () => {
    let tree = screen('reviewing');
    tick(withdrawBox(tree), false);
    tree = screen('reviewing');
    await click(byName(tree, 'Action', 'button'));
    expect(asked).toEqual([]);
    expect(actions.resolveReportAction).toHaveBeenCalledWith({ id: REPORT, status: 'actioned', resolution: '', withdrawListing: false });
  });

  it('CONTROL-AEFC98047593 CONTROL-86E4FEE1D9F1 CONTROL-8890E61C11C0 an action that never reaches the server says so on the control and frees it', async () => {
    const offline = new Error('Failed to fetch');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    actions.startReviewAction.mockRejectedValue(offline);
    actions.resolveReportAction.mockRejectedValue(offline);
    const message = 'Could not reach the server. Check your connection and try again.';

    let tree = screen('open');
    await expect(click(byName(tree, 'Start review', 'button'))).resolves.toBeUndefined();
    tree = screen('open');
    expect(has(tree, message)).toBe(true);
    expect(buttons(tree).map((button) => button.props.disabled)).toEqual([false, false, false]);

    resetHookSlots(h.hooks);
    tree = screen('reviewing');
    await expect(click(byName(tree, 'Action', 'button'))).resolves.toBeUndefined();
    tree = screen('reviewing');
    expect(has(tree, message)).toBe(true);

    resetHookSlots(h.hooks);
    tree = screen('reviewing');
    await expect(click(byName(tree, 'Dismiss', 'button'))).resolves.toBeUndefined();
    tree = screen('reviewing');
    expect(has(tree, message)).toBe(true);
    expect(actions.resolveReportAction).toHaveBeenCalledTimes(2);
    vi.restoreAllMocks();
  });

  it('CONTROL-3AE0B02D1DCE the note stops at the 1000 characters the server keeps', () => {
    const note = noteField(screen('reviewing'));
    expect(note.props.maxLength).toBe(1000);
  });
});
