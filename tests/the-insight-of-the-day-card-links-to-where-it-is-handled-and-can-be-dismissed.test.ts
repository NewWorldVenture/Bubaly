// components/dashboard/insight-hero.tsx — the one "insight of the day" card on
// Home. It has two controls: the CTA link that deep-links to where the insight
// is handled, and the ✕ that dismisses it (the server marks the row dismissed
// and the next-best insight surfaces on refresh).
//
// The real InsightHero (and its real WhyThis and explainInsight), rendered with
// tests/helpers/module-harness.tsx. Only the module boundaries are mocked: the
// dismiss server action, the AI-feedback server action and the router.
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { allByName, byName, click, nodes, render, text } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const server = vi.hoisted(() => ({
  dismissInsightAction: vi.fn(),
  actOnInsightAction: vi.fn(),
  recordAiFeedbackAction: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: server.refresh, push: vi.fn(), replace: vi.fn() }) }));
vi.mock('@/app/(app)/dashboard/insight-actions', () => ({
  dismissInsightAction: server.dismissInsightAction,
  actOnInsightAction: server.actOnInsightAction,
}));
vi.mock('@/app/(app)/dashboard/ai-feedback-actions', () => ({ recordAiFeedbackAction: server.recordAiFeedbackAction }));

const { InsightHero } = await import('@/components/dashboard/insight-hero');

type Insight = { id: string; kind: string; title: string; detail: string; href: string; impact?: number; alternatives?: number };

const homework: Insight = {
  id: 'insight-7f3a', kind: 'homework', title: 'Maths worksheet due tomorrow',
  detail: 'Sam has not started it yet', href: '/school?tab=homework&item=hw-42',
};

function card(insight: Insight = homework) {
  return render(h.hooks, createElement(InsightHero, { insight }));
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  server.dismissInsightAction.mockReset();
  server.actOnInsightAction.mockReset();
  server.recordAiFeedbackAction.mockReset();
  server.refresh.mockReset();
});

describe('the insight of the day card', () => {
  it('CONTROL-FF7CDF8E0F1F the CTA is one link named for the insight kind that deep-links to where the insight is handled', () => {
    const tree = card();
    expect(text(tree)).toContain('Insight of the day');
    expect(text(tree)).toContain('Maths worksheet due tomorrow');
    expect(text(tree)).toContain('Sam has not started it yet');

    const links = nodes(tree).filter((node) => node.type === 'a');
    expect(links).toHaveLength(1);
    const cta = byName(tree, 'Review', 'a');
    expect(cta).toBe(links[0]);
    expect(cta.props.href).toBe('/school?tab=homework&item=hw-42');
    // Following the link writes nothing: it is navigation only.
    expect(cta.props.onClick).toBeUndefined();
    expect(server.dismissInsightAction).not.toHaveBeenCalled();

    // A different kind names a different action and goes to its own page.
    resetHookSlots(h.hooks);
    const grocery = card({ ...homework, id: 'insight-9b', kind: 'grocery', title: 'Milk is low', href: '/grocery' });
    const groceryCta = byName(grocery, 'Open list', 'a');
    expect(groceryCta.props.href).toBe('/grocery');
    expect(allByName(grocery, 'Review', 'a')).toHaveLength(0);

    // A kind the card does not know still gets a usable link, never a blank one.
    resetHookSlots(h.hooks);
    const unknown = card({ ...homework, id: 'insight-x', kind: 'something_new', href: '/insights/x' });
    expect(byName(unknown, 'View', 'a').props.href).toBe('/insights/x');
  });

  it('CONTROL-C0AB714C06A9 the named dismiss button sends this insight to the server, hides the card and refreshes for the next-best one', async () => {
    server.dismissInsightAction.mockResolvedValue({ ok: true });
    const tree = card();
    const dismiss = byName(tree, 'Dismiss insight', 'button');
    expect(dismiss.props.type).toBe('button');
    expect(dismiss.props.disabled).toBe(false);

    await click(dismiss);
    expect(server.dismissInsightAction).toHaveBeenCalledTimes(1);
    expect(server.dismissInsightAction).toHaveBeenCalledWith('insight-7f3a');
    expect(server.refresh).toHaveBeenCalledTimes(1);

    // The screen: the card is gone.
    const after = card();
    expect(after).toBeNull();
    expect(text(after)).not.toContain('Maths worksheet due tomorrow');
  });

  it('CONTROL-C0AB714C06A9 a dismiss the server refuses puts the card back and does not refresh', async () => {
    server.dismissInsightAction.mockResolvedValue({ ok: false, error: 'Invalid insight' });
    const tree = card();
    await click(byName(tree, 'Dismiss insight', 'button'));
    expect(server.dismissInsightAction).toHaveBeenCalledWith('insight-7f3a');
    expect(server.refresh).not.toHaveBeenCalled();

    const after = card();
    expect(text(after)).toContain('Maths worksheet due tomorrow');
    expect(byName(after, 'Dismiss insight', 'button').props.disabled).toBe(false);
  });

  it('CONTROL-C0AB714C06A9 a dismiss the server refuses tells the user why, and a retry that succeeds clears it', async () => {
    server.dismissInsightAction.mockResolvedValueOnce({ ok: false, error: 'Invalid insight' });
    await click(byName(card(), 'Dismiss insight', 'button'));

    const after = card();
    const alerts = nodes(after).filter((node) => node.props.role === 'alert');
    expect(alerts).toHaveLength(1);
    expect(text(alerts[0])).toBe('Invalid insight');

    // Retry from the restored card: it goes, and the message goes with it.
    server.dismissInsightAction.mockResolvedValueOnce({ ok: true });
    await click(byName(after, 'Dismiss insight', 'button'));
    expect(server.dismissInsightAction).toHaveBeenCalledTimes(2);
    expect(server.refresh).toHaveBeenCalledTimes(1);
    expect(card()).toBeNull();
  });

  it('CONTROL-C0AB714C06A9 a dismiss whose request never reaches the server puts the card back with a translated message', async () => {
    server.dismissInsightAction.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await click(byName(card(), 'Dismiss insight', 'button'));
    expect(server.refresh).not.toHaveBeenCalled();

    const after = card();
    expect(text(after)).toContain('Maths worksheet due tomorrow');
    const alerts = nodes(after).filter((node) => node.props.role === 'alert');
    expect(alerts).toHaveLength(1);
    expect(text(alerts[0])).toBe('Couldn’t dismiss this insight. Try again.');
  });
});
