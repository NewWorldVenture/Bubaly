// components/marketplace/order-controls.tsx — the two controls each row of the
// marketplace Orders page carries:
//
//   OrderControls — one button per next step of the order (Confirm, Start,
//     Mark returned, Complete, Cancel), offered from ORDER_TRANSITIONS and only
//     to the side that may take it. A click calls setOrderStatusAction.
//   ReviewForm — "Leave a review" on a completed exchange: a 1–5 star radio
//     group, a comment, Post review and Cancel.
//
// The real components, rendered with tests/helpers/module-harness.tsx. The two
// server actions are the module boundary and are mocked.
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { allByName, byName, change, click, has, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const actions = vi.hoisted(() => ({
  setOrderStatusAction: vi.fn(async (_orderId: string, _status: string) => ({ ok: true } as { ok: boolean; error?: string })),
  leaveReviewAction: vi.fn(async (_input: { orderId: string; rating: number; comment?: string }) => ({ ok: true } as { ok: boolean; error?: string })),
}));
const asked = vi.hoisted(() => [] as { title: string; body?: string; confirmLabel?: string; cancelLabel?: string }[]);

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/app/(app)/marketplace/actions', () => actions);
vi.mock('@/components/ui/confirm', async () => {
  const harness = (await import('./helpers/module-harness')).confirmModule(h);
  return { useConfirm: () => async (request: (typeof asked)[number]) => { asked.push(request); return harness.useConfirm()(); } };
});

const { OrderControls, ReviewForm } = await import('@/components/marketplace/order-controls');

type Role = 'buyer' | 'seller';
const controls = (status: string, viewerRole: Role, orderId = 'order-7') =>
  render(h.hooks, createElement(OrderControls, { orderId, status, viewerRole }));
const review = () => render(h.hooks, createElement(ReviewForm, { orderId: 'order-9' }));
const buttons = (tree: unknown) => nodes(tree as never).filter((n) => n.type === 'button');
const names = (tree: unknown) => buttons(tree).map((b) => text(b).trim());
const commentBox = (tree: unknown): Node => {
  const boxes = nodes(tree as never).filter((n) => n.type === 'textarea');
  expect(boxes).toHaveLength(1);
  return boxes[0];
};

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts.success = [];
  h.toasts.error = [];
  h.confirmAnswer = true;
  asked.length = 0;
  actions.setOrderStatusAction.mockReset().mockResolvedValue({ ok: true });
  actions.leaveReviewAction.mockReset().mockResolvedValue({ ok: true });
});

describe('an order step button', () => {
  it('CONTROL-B83B01ED5AFF a step button moves the order to the status it names and says so, and a refused step shows the action\'s error', async () => {
    // A requested order offers the seller Confirm (and Cancel); a confirmed one, Start.
    let tree = controls('requested', 'seller', 'order-7');
    expect(names(tree)).toEqual(['Confirm', 'Cancel']);
    const confirm = byName(tree, 'Confirm', 'button');
    expect(confirm.props.type).toBe('button');
    expect(confirm.props.disabled).toBe(false);
    await click(confirm);
    expect(actions.setOrderStatusAction).toHaveBeenCalledTimes(1);
    expect(actions.setOrderStatusAction).toHaveBeenCalledWith('order-7', 'confirmed');
    expect(h.toasts.success).toEqual(['Confirm ✓']);

    // A different order, a different step: Start moves 'order-8' to active.
    resetHookSlots(h.hooks);
    tree = controls('confirmed', 'buyer', 'order-8');
    expect(names(tree)).toEqual(['Start', 'Cancel']);
    actions.setOrderStatusAction.mockResolvedValueOnce({ ok: false, error: 'That step is no longer available.' });
    await click(byName(tree, 'Start', 'button'));
    expect(actions.setOrderStatusAction).toHaveBeenLastCalledWith('order-8', 'active');
    expect(h.toasts.error).toEqual(['That step is no longer available.']);
    expect(h.toasts.success).toEqual(['Confirm ✓']);
    // Moving an order forward is not destructive: nothing was asked.
    expect(asked).toEqual([]);
  });

  it('the Cancel step asks before it cancels the order, and a no leaves the order as it was', async () => {
    const tree = controls('confirmed', 'seller', 'order-5');
    const cancel = byName(tree, 'Cancel', 'button');
    expect(cancel.props.type).toBe('button');

    h.confirmAnswer = false;
    await click(cancel);
    expect(asked).toEqual([{ title: 'Cancel this order?', body: 'This can’t be undone.', confirmLabel: 'Cancel order', cancelLabel: 'Keep order' }]);
    expect(actions.setOrderStatusAction).not.toHaveBeenCalled();
    expect(h.toasts.success).toEqual([]);

    h.confirmAnswer = true;
    await click(cancel);
    expect(asked).toHaveLength(2);
    expect(actions.setOrderStatusAction).toHaveBeenCalledTimes(1);
    expect(actions.setOrderStatusAction).toHaveBeenCalledWith('order-5', 'cancelled');
    expect(h.toasts.success).toEqual(['Cancel ✓']);
  });

  it('offers returned and complete to the seller alone, and nothing on a finished order', () => {
    expect(names(controls('active', 'seller'))).toEqual(['Mark returned', 'Complete']);
    expect(controls('active', 'buyer')).toBeNull();
    expect(names(controls('returned', 'seller'))).toEqual(['Complete']);
    expect(controls('completed', 'seller')).toBeNull();
    expect(controls('cancelled', 'buyer')).toBeNull();
    expect(controls('not-a-status', 'seller')).toBeNull();
  });
});

describe('the review form', () => {
  it('CONTROL-088E043C962A the Leave a review button opens the rating and comment form', async () => {
    let tree = review();
    expect(buttons(tree)).toHaveLength(1);
    const open = byName(tree, 'Leave a review', 'button');
    expect(open.props.type).toBe('button');
    expect(nodes(tree).some((n) => n.props.role === 'radiogroup')).toBe(false);

    await click(open);
    tree = review();
    const group = nodes(tree).filter((n) => n.props.role === 'radiogroup');
    expect(group).toHaveLength(1);
    expect(group[0].props['aria-label']).toBe('Rating');
    expect(allByName(tree, /^(1 star|\d stars)$/)).toHaveLength(5);
    expect(byName(tree, 'Post review', 'button')).toBeTruthy();
    expect(allByName(tree, 'Leave a review')).toHaveLength(0);
  });

  it('CONTROL-7213263C6048 a star radio picks that rating: it alone is checked and the review carries it', async () => {
    await click(byName(review(), 'Leave a review', 'button'));
    let tree = review();
    const stars = nodes(tree).filter((n) => n.props.role === 'radio');
    expect(stars.map((s) => s.props['aria-label'])).toEqual(['1 star', '2 stars', '3 stars', '4 stars', '5 stars']);
    // Five is the default; pick two.
    expect(stars.map((s) => s.props['aria-checked'])).toEqual([false, false, false, false, true]);
    await click(byName(tree, '2 stars', 'button'));
    tree = review();
    expect(nodes(tree).filter((n) => n.props.role === 'radio').map((s) => s.props['aria-checked']))
      .toEqual([false, true, false, false, false]);

    await click(byName(tree, 'Post review', 'button'));
    expect(actions.leaveReviewAction).toHaveBeenCalledWith({ orderId: 'order-9', rating: 2, comment: '' });
  });

  it('CONTROL-423322AF9B4C the comment box keeps what is typed and the review carries it', async () => {
    await click(byName(review(), 'Leave a review', 'button'));
    let tree = review();
    const box = commentBox(tree);
    expect(box.props.placeholder).toBe('How did it go?');
    expect(box.props.value).toBe('');
    change(box, 'Spotless bike, returned on time');
    tree = review();
    expect(commentBox(tree).props.value).toBe('Spotless bike, returned on time');

    await click(byName(tree, 'Post review', 'button'));
    expect(actions.leaveReviewAction).toHaveBeenCalledWith({ orderId: 'order-9', rating: 5, comment: 'Spotless bike, returned on time' });
  });

  it('CONTROL-83C5307BAC2D Post review sends the rating and comment, then thanks the reviewer; a refusal keeps the form and shows why', async () => {
    await click(byName(review(), 'Leave a review', 'button'));
    let tree = review();
    await click(byName(tree, '4 stars', 'button'));
    tree = review();
    change(commentBox(tree), 'Friendly hand-off');
    tree = review();

    // Refused first: the error is shown and nothing typed is lost.
    actions.leaveReviewAction.mockResolvedValueOnce({ ok: false, error: 'You already reviewed this exchange.' });
    const post = byName(tree, 'Post review', 'button');
    expect(post.props.disabled).toBe(false);
    await click(post);
    expect(h.toasts.error).toEqual(['You already reviewed this exchange.']);
    tree = review();
    expect(commentBox(tree).props.value).toBe('Friendly hand-off');
    expect(has(tree, 'Review sent')).toBe(false);

    // Then accepted: the screen thanks them and the form is gone.
    await click(byName(tree, 'Post review', 'button'));
    expect(actions.leaveReviewAction).toHaveBeenCalledTimes(2);
    expect(actions.leaveReviewAction).toHaveBeenLastCalledWith({ orderId: 'order-9', rating: 4, comment: 'Friendly hand-off' });
    expect(h.toasts.success).toEqual(['Review posted']);
    tree = review();
    expect(text(tree)).toBe('Review sent — thanks!');
    expect(buttons(tree)).toHaveLength(0);
  });

  it('CONTROL-14737C07A98C the form\'s Cancel closes it without posting, back to Leave a review', async () => {
    await click(byName(review(), 'Leave a review', 'button'));
    let tree = review();
    const cancel = byName(tree, 'Cancel', 'button');
    await click(cancel);
    expect(actions.leaveReviewAction).not.toHaveBeenCalled();
    tree = review();
    expect(nodes(tree).some((n) => n.props.role === 'radiogroup')).toBe(false);
    expect(byName(tree, 'Leave a review', 'button')).toBeTruthy();
  });
});
