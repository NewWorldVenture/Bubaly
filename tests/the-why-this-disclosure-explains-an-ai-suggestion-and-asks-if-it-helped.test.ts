// components/ai/why-this.tsx — the "Why this?" disclosure under every AI
// suggestion (Home insight, autopilot, agents, voting). It has three controls:
// the disclosure toggle, and the Helpful / Not helpful answers, which call
// recordAiFeedbackAction and thank the member on screen.
//
// The real WhyThis, rendered with tests/helpers/module-harness.tsx. Only the
// server action is mocked.
import { createElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { byName, click, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import type { Explanation } from '@/lib/ai/explanation';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const record = vi.hoisted(() => vi.fn());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/app/(app)/dashboard/ai-feedback-actions', () => ({ recordAiFeedbackAction: record }));

const { WhyThis } = await import('@/components/ai/why-this');

const explanation: Explanation = {
  reason: 'Groceries run out on Thursdays and the list is empty.',
  factors: [
    { label: 'Confidence', value: '92%', detail: 'Bubaly can auto-handle' },
    { label: 'Signal', value: 'Grocery list' },
  ],
  tip: 'Add milk before Wednesday evening.',
};

type Extra = { hideFeedback?: boolean; compact?: boolean };

function view(extra: Extra = {}): ReactNode {
  return render(h.hooks, createElement(WhyThis, {
    explanation, surface: 'insight', refId: 'insight-77', refKind: 'groceries', ...extra,
  }));
}

const buttons = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'button');

async function openPanel(): Promise<ReactNode> {
  const toggle = byName(view(), 'Why this?', 'button');
  await click(toggle);
  return view();
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  record.mockReset().mockResolvedValue({ ok: true });
});

describe('the Why this? disclosure', () => {
  it('CONTROL-EF093A1543AB the Why this? toggle is named, opens the reason, factors and tip, and closes again', async () => {
    let tree = view();
    const toggle: Node = byName(tree, 'Why this?', 'button');
    expect(buttons(tree)).toEqual([toggle]);
    expect(toggle.props.type).toBe('button');
    expect(toggle.props['aria-expanded']).toBe(false);
    expect(text(tree)).not.toContain(explanation.reason);

    await click(toggle);
    tree = view();
    const opened = byName(tree, 'Why this?', 'button');
    expect(opened.props['aria-expanded']).toBe(true);
    const shown = text(tree);
    expect(shown).toContain(explanation.reason);
    expect(shown).toContain('Confidence');
    expect(shown).toContain('92%');
    expect(shown).toContain(' · Bubaly can auto-handle');
    expect(shown).toContain('Grocery list');
    expect(shown).toContain(explanation.tip);
    expect(shown).toContain('Was this helpful?');
    expect(nodes(tree).filter((node) => node.type === 'dt').map(text)).toEqual(['Confidence', 'Signal']);

    await click(opened);
    tree = view();
    expect(byName(tree, 'Why this?', 'button').props['aria-expanded']).toBe(false);
    expect(text(tree)).not.toContain(explanation.reason);
    expect(record).not.toHaveBeenCalled();
  });

  it('a read-only explanation shows the reason with no Helpful / Not helpful answers', async () => {
    let tree = view({ hideFeedback: true });
    await click(byName(tree, 'Why this?', 'button'));
    tree = view({ hideFeedback: true });
    expect(text(tree)).toContain(explanation.reason);
    expect(text(tree)).not.toContain('Was this helpful?');
    expect(buttons(tree)).toHaveLength(1);
  });

  it('CONTROL-BFAE88377F89 the Helpful answer records a helpful signal for this suggestion and thanks the member', async () => {
    let tree: ReactNode = await openPanel();
    const helpful = byName(tree, 'Helpful', 'button');
    expect(helpful.props.type).toBe('button');
    expect(helpful.props.disabled).toBe(false);

    await click(helpful);
    expect(record).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledWith({
      surface: 'insight', signal: 'helpful', refId: 'insight-77', refKind: 'groceries',
      reason: explanation.reason,
    });

    tree = view();
    expect(text(tree)).toContain('Thanks — Bubaly will use that.');
    expect(text(tree)).not.toContain('Was this helpful?');
    expect(buttons(tree)).toHaveLength(1); // only the toggle is left: one answer per suggestion
  });

  it('CONTROL-7957C3BDFB30 the Not helpful answer records a not_helpful signal for this suggestion and thanks the member', async () => {
    let tree: ReactNode = await openPanel();
    const notHelpful = byName(tree, 'Not helpful', 'button');
    expect(notHelpful).not.toBe(byName(tree, 'Helpful', 'button'));
    expect(notHelpful.props.type).toBe('button');
    expect(notHelpful.props.disabled).toBe(false);

    await click(notHelpful);
    expect(record).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledWith({
      surface: 'insight', signal: 'not_helpful', refId: 'insight-77', refKind: 'groceries',
      reason: explanation.reason,
    });

    tree = view();
    expect(text(tree)).toContain('Thanks — Bubaly will use that.');
    expect(buttons(tree)).toHaveLength(1);
  });

  it('a refused answer takes the thanks back and offers both answers again', async () => {
    record.mockResolvedValue({ ok: false, error: 'You are not a member of this family.' });
    let tree: ReactNode = await openPanel();
    await click(byName(tree, 'Not helpful', 'button'));
    expect(record).toHaveBeenCalledTimes(1);

    tree = view();
    expect(text(tree)).not.toContain('Thanks — Bubaly will use that.');
    expect(text(tree)).toContain('Was this helpful?');
    await click(byName(tree, 'Helpful', 'button'));
    expect(record).toHaveBeenCalledTimes(2);
    expect(record.mock.calls[1][0]).toMatchObject({ signal: 'helpful' });
  });

  it('a refused answer says why on screen, and the message clears when the member answers again', async () => {
    record.mockResolvedValueOnce({ ok: false, error: 'You are not a member of this family.' });
    let tree: ReactNode = await openPanel();
    await click(byName(tree, 'Helpful', 'button'));

    tree = view();
    const alerts = nodes(tree).filter((node) => node.props.role === 'alert');
    expect(alerts.map(text)).toEqual(['You are not a member of this family.']);
    expect(text(tree)).not.toContain('Thanks — Bubaly will use that.');

    await click(byName(tree, 'Not helpful', 'button'));
    tree = view();
    expect(nodes(tree).filter((node) => node.props.role === 'alert')).toHaveLength(0);
    expect(text(tree)).toContain('Thanks — Bubaly will use that.');
  });

  it('an answer that never reaches the server takes the thanks back and says it was not saved', async () => {
    record.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    let tree: ReactNode = await openPanel();
    await click(byName(tree, 'Not helpful', 'button'));
    expect(record).toHaveBeenCalledTimes(1);

    tree = view();
    expect(text(tree)).not.toContain('Thanks — Bubaly will use that.');
    const alerts = nodes(tree).filter((node) => node.props.role === 'alert');
    expect(alerts.map(text)).toEqual(['Couldn’t save your answer. Try again.']);
    expect(byName(tree, 'Not helpful', 'button').props.disabled).toBe(false);
  });
});
