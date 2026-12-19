// components/modules/move-date-recalculation.tsx — the "Review move-date change"
// dialog the move planner opens (components/modules/moving-module.tsx). A
// parent or adult picks a new date, asks the server for a review of every
// deadline that would shift, and only then may apply exactly that review.
//
// The real component, rendered with tests/helpers/module-harness.tsx. Only the
// network (`fetch` to /api/moving/recalculate) is faked.
import { createElement, useState, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { byName, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import type { MoveDatePreview, MoveDateResult, MoveDateReviewContext, MoveDateTask } from '@/lib/moving/recalculation';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);

const { MoveDateRecalculation } = await import('@/components/modules/move-date-recalculation');

const context: MoveDateReviewContext = {
  familyId: '11111111-1111-4111-8111-111111111111',
  userId: '22222222-2222-4222-8222-222222222222',
  memberId: '33333333-3333-4333-8333-333333333333',
  role: 'parent', active: true,
};
const move = { id: '44444444-4444-4444-8444-444444444444', move_date: '2026-09-20', updated_at: '2026-09-06T12:00:00.000Z', status: 'planning' };
const NEW_DATE = '2026-10-04';
const LATER_DATE = '2026-10-11';
const SAVED_REQUEST = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

function task(index: number, title: string, patch: Partial<MoveDateTask> = {}): MoveDateTask {
  return {
    id: '55555555-5555-4555-8555-' + String(index).padStart(12, '0'), title, status: 'todo', mode: 'relative',
    offsetDays: -7, dueDate: '2026-09-13', nextDueDate: '2026-09-27', updatedAt: move.updated_at, action: 'shift', reason: 'relative', ...patch,
  };
}
function preview(toDate = NEW_DATE): MoveDatePreview {
  const shift = (offset: number, from: string, to: string) => ({ offsetDays: offset, dueDate: from, nextDueDate: to });
  return {
    version: 1, familyId: context.familyId, memberId: context.memberId!, moveId: move.id,
    fromDate: move.move_date, toDate, moveUpdatedAt: move.updated_at,
    tasks: [
      task(1, 'Pack moving boxes', shift(-7, '2026-09-13', toDate === NEW_DATE ? '2026-09-27' : '2026-10-04')),
      task(2, 'Fixed inspection', { mode: 'fixed', dueDate: '2026-09-14', nextDueDate: '2026-09-14', action: 'preserve', reason: 'fixed' }),
    ],
    changes: 1,
  };
}
const reviewed = (toDate = NEW_DATE): MoveDateResult => ({ preview: preview(toDate), applied: false, requestId: null, appliedAt: null });
const saved = (requestId: string, toDate = NEW_DATE): MoveDateResult => ({ preview: preview(toDate), applied: true, requestId, appliedAt: '2026-09-06T12:05:00.000Z' });
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
const onSaved = vi.fn();
const onClose = vi.fn();

// The dialog's parent, as the move planner holds it: open until the dialog
// closes it or a save lands.
function Planner({ ctx, target }: { ctx: MoveDateReviewContext; target: typeof move }) {
  const [open, setOpen] = useState(true);
  return createElement('main', null, open
    ? createElement(MoveDateRecalculation, {
      context: ctx, move: target,
      onClose: () => { onClose(); setOpen(false); },
      onSaved: (result) => { onSaved(result); setOpen(false); },
    })
    : 'planner');
}
const screen = (ctx = context, target = move) => render(h.hooks, createElement(Planner, { ctx, target }));
const dialog = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const alerts = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'alert').map((node) => text(node));
const dateInput = (tree: ReactNode) => byName(tree, 'New move date', 'input');
const reviewButton = (tree: ReactNode) => byName(tree, 'Review date change', 'button');
const applyButton = (tree: ReactNode) => byName(tree, 'Apply reviewed date change', 'button');
const sent = (call: number) => JSON.parse(String(fetchMock.mock.calls[call][1].body)) as Record<string, unknown>;

/** Fire a click without awaiting the request it starts. */
function press(node: Node): Promise<unknown> {
  return (node.props.onClick as (e: unknown) => Promise<unknown>)({ preventDefault() {}, stopPropagation() {} });
}
function type(tree: ReactNode, value: string) {
  (dateInput(tree).props.onChange as (e: unknown) => void)({ target: { value } });
}
async function reviewTo(value: string, body: MoveDateResult = reviewed(value)) {
  let tree = screen();
  type(tree, value);
  tree = screen();
  fetchMock.mockResolvedValueOnce(reply(body));
  await press(reviewButton(tree));
  await settle();
  return screen();
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  fetchMock.mockReset();
  onSaved.mockReset();
  onClose.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('the move-date review dialog', () => {
  it('CONTROL-A5473377CBD5 the dialog is named for the review and its own close (Escape, backdrop) dismisses it without a request', () => {
    const tree = screen();
    const [modal] = dialog(tree);
    expect(dialog(tree)).toHaveLength(1);
    expect(modal.props['aria-label']).toBe('Review move-date change');
    expect(text(tree)).toContain('Recorded move date: 2026-09-20');
    (modal.props.onClose as () => void)();
    const after = screen();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(dialog(after)).toHaveLength(0);
    expect(text(after)).toBe('planner');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('CONTROL-2BDE05130B22 the visible "New move date" label wraps the date field it names', () => {
    const tree = screen();
    const labels = nodes(tree).filter((node) => node.type === 'label');
    expect(labels).toHaveLength(1);
    const [label] = labels;
    const field = dateInput(tree);
    expect(nodes(label.props.children as ReactNode)).toContain(field);
    expect(text(label)).toBe('New move date');
    expect(field.props['aria-label']).toBe(text(label));
  });

  it('CONTROL-1198411A2867 typing a new date into the date field enables the review and a cleared date disables it again', () => {
    let tree = screen();
    const field = dateInput(tree);
    expect(field.props.type).toBe('date');
    expect(field.props.min).toBe('0001-01-01');
    expect(field.props.max).toBe('9999-12-31');
    expect(field.props.value).toBe('2026-09-20');
    expect(field.props.disabled).toBe(false);
    // Unchanged date: nothing to review.
    expect(reviewButton(tree).props.disabled).toBe(true);

    type(tree, LATER_DATE);
    tree = screen();
    expect(dateInput(tree).props.value).toBe(LATER_DATE);
    expect(reviewButton(tree).props.disabled).toBe(false);

    type(tree, '');
    tree = screen();
    expect(dateInput(tree).props.value).toBe('');
    expect(reviewButton(tree).props.disabled).toBe(true);
  });

  it('CONTROL-1198411A2867 changing the date after a review throws that review away so it cannot be applied to another date', async () => {
    let tree: ReactNode = await reviewTo(NEW_DATE);
    expect(byName(tree, 'Reviewed deadline changes', 'section')).toBeDefined();
    expect(applyButton(tree).props.disabled).toBe(false);
    type(tree, LATER_DATE);
    tree = screen();
    expect(nodes(tree).some((node) => node.props['aria-label'] === 'Reviewed deadline changes')).toBe(false);
    expect(applyButton(tree).props.disabled).toBe(true);
  });

  it('CONTROL-DBFC46387157 Review date change posts the chosen date, shows pending, then lists every deadline that shifts or stays', async () => {
    let tree = screen();
    type(tree, NEW_DATE);
    tree = screen();
    const button = reviewButton(tree);
    expect(button.props.type).toBe('button');
    let answer!: (r: Response) => void;
    fetchMock.mockReturnValueOnce(new Promise<Response>((resolve) => { answer = resolve; }));
    const running = press(button);
    tree = screen();
    expect(reviewButton(tree).props['data-loading']).toBe(true);
    expect(reviewButton(tree).props.disabled).toBe(true);
    expect(dateInput(tree).props.disabled).toBe(true);
    expect(applyButton(tree).props.disabled).toBe(true);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('/api/moving/recalculate');
    expect(fetchMock.mock.calls[0][1].method).toBe('POST');
    expect(sent(0)).toEqual({ familyId: context.familyId, memberId: context.memberId, moveId: move.id, date: NEW_DATE });

    answer(reply(reviewed()));
    await running;
    await settle();
    tree = screen();
    const section = byName(tree, 'Reviewed deadline changes', 'section');
    expect(text(section)).toContain('2026-09-20 to 2026-10-04');
    expect(text(section)).toContain('1 deadlines shift; 1 stay unchanged.');
    expect(text(section)).toContain('Pack moving boxes');
    expect(text(section)).toContain('2026-09-13 to 2026-09-27');
    expect(text(section)).toContain('Follows the move date');
    expect(text(section)).toContain('Fixed inspection');
    expect(text(section)).toContain('2026-09-14 (unchanged)');
    expect(text(section)).toContain('Fixed date: kept');
    expect(reviewButton(tree).props['data-loading']).toBe(false);
    expect(applyButton(tree).props.disabled).toBe(false);
  });

  it('CONTROL-DBFC46387157 a refused review shows its error and offers nothing to apply', async () => {
    let tree = screen();
    type(tree, NEW_DATE);
    tree = screen();
    fetchMock.mockResolvedValueOnce(reply({ error: 'stale' }, 409));
    await press(reviewButton(tree));
    await settle();
    tree = screen();
    expect(alerts(tree)).toEqual(['The move or its tasks changed. Review the current deadlines again before saving.']);
    expect(applyButton(tree).props.disabled).toBe(true);
    expect(reviewButton(tree).props.disabled).toBe(false);
  });

  it('CONTROL-DBFC46387157 a review the network loses says no dates changed', async () => {
    let tree = screen();
    type(tree, NEW_DATE);
    tree = screen();
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await press(reviewButton(tree));
    await settle();
    tree = screen();
    expect(alerts(tree)).toEqual(['The date review could not be loaded. No dates were changed.']);
    expect(applyButton(tree).props.disabled).toBe(true);
  });

  it('CONTROL-DBFC46387157 CONTROL-1198411A2867 a member who is not an active parent or adult sees why and cannot change the date or review it', () => {
    const tree = screen({ ...context, role: 'child' });
    expect(alerts(tree)).toEqual(['An active parent or adult must change the date of an open move.']);
    expect(dateInput(tree).props.disabled).toBe(true);
    expect(reviewButton(tree).props.disabled).toBe(true);
    expect(applyButton(tree).props.disabled).toBe(true);
  });

  it('CONTROL-3F67FA959C18 Cancel closes the dialog without sending anything', async () => {
    let tree: ReactNode = await reviewTo(NEW_DATE);
    const cancel = byName(tree, 'Cancel', 'button');
    expect(cancel.props.type).toBe('button');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await press(cancel);
    tree = screen();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSaved).not.toHaveBeenCalled();
    expect(dialog(tree)).toHaveLength(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('CONTROL-25915CACE154 Apply reviewed date change sends exactly the reviewed preview with a request id, then hands the saved result back and the dialog closes', async () => {
    let tree = screen();
    expect(applyButton(tree).props.disabled).toBe(true);
    tree = await reviewTo(NEW_DATE) as ReactNode;
    const apply = applyButton(tree);
    expect(apply.props.type).toBe('button');
    expect(apply.props.disabled).toBe(false);

    let answer!: (r: Response) => void;
    fetchMock.mockReturnValueOnce(new Promise<Response>((resolve) => { answer = resolve; }));
    const running = press(apply);
    tree = screen();
    expect(applyButton(tree).props['data-loading']).toBe(true);
    expect(byName(tree, 'Review date change', 'button').props.disabled).toBe(true);
    expect(dateInput(tree).props.disabled).toBe(true);

    const body = sent(1);
    expect(body).toMatchObject({ familyId: context.familyId, memberId: context.memberId, moveId: move.id, date: NEW_DATE });
    expect(body.expected).toEqual(preview());
    expect(body.requestId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);

    const result = saved(String(body.requestId));
    answer(reply(result));
    await running;
    await settle();
    tree = screen();
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(onSaved).toHaveBeenCalledWith(result);
    expect(dialog(tree)).toHaveLength(0);
  });

  it('CONTROL-25915CACE154 a failed apply keeps the review on screen with its error and retries with the same request id', async () => {
    let tree: ReactNode = await reviewTo(NEW_DATE);
    fetchMock.mockResolvedValueOnce(reply({ error: 'boom' }, 500));
    await press(applyButton(tree));
    await settle();
    tree = screen();
    expect(alerts(tree)).toEqual(['The save could not be confirmed. Retry this reviewed change with the same request identifier, or refresh to see the current dates.']);
    expect(onSaved).not.toHaveBeenCalled();
    expect(dialog(tree)).toHaveLength(1);
    expect(byName(tree, 'Reviewed deadline changes', 'section')).toBeDefined();
    const first = sent(1).requestId;

    const retry = applyButton(tree);
    expect(retry.props.disabled).toBe(false);
    fetchMock.mockResolvedValueOnce(reply(saved(String(first))));
    await press(retry);
    await settle();
    tree = screen();
    expect(sent(2).requestId).toBe(first);
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(dialog(tree)).toHaveLength(0);
  });

  it('CONTROL-25915CACE154 an apply answered for a different review is not reported as saved', async () => {
    let tree: ReactNode = await reviewTo(NEW_DATE);
    fetchMock.mockResolvedValueOnce(reply(saved(SAVED_REQUEST)));
    await press(applyButton(tree));
    await settle();
    tree = screen();
    expect(onSaved).not.toHaveBeenCalled();
    expect(alerts(tree)).toEqual(['The save response could not be confirmed. Retry this same reviewed change or refresh; do not assume it failed.']);
    expect(dialog(tree)).toHaveLength(1);
  });
});
