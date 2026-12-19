// components/assistant/result-pane.tsx — the centre pane of the assistant
// workspace (components/modules/assistant-module.tsx mounts it as `plan`).
// It groups every card the conversation produced by the turn that produced
// it, newest first, headed by the request; renders each card with the real
// ResultCardView (so a card's follow-ups reach `onAsk` and an approval card's
// buttons reach the approvals service); highlights and scrolls to the card
// the thread points at; and, when told the conversation could not load,
// shows an ErrorState whose "Try again" calls `onRetry`.
//
// The REAL ResultPane, the REAL ResultCardView and card kinds, the REAL
// ErrorState, rendered with tests/helpers/module-harness.tsx. Only module
// boundaries are replaced: the approvals server actions, the router, toast,
// the locale provider, next/link and the UI primitives.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApprovalResultCard, ResultCard } from '@/lib/ai/result-cards';
import { allByName, byName, click, has, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import { at } from './helpers/source-order';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const actions = vi.hoisted(() => ({ decideApproval: vi.fn(), editAndApproveApproval: vi.fn() }));
const router = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn() }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('@/app/(app)/dashboard/approvals-actions', () => actions);
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);

const { ResultPane, cardId } = await import('@/components/assistant/result-pane');
type PaneProps = Parameters<typeof ResultPane>[0];
type Message = PaneProps['messages'][number];
const { MealPlanCardSchema } = await import('@/lib/ai/result-cards');

const NOW = new Date('2026-10-10T15:00:00Z');

const mealPlan = MealPlanCardSchema.parse({
  kind: 'meal_plan',
  title: 'Dinners this week',
  subtitle: null,
  days: [
    { date: '2026-10-12', label: 'Monday', meals: [{ meal_type: 'dinner', name: 'Lentil soup' }] },
    { date: '2026-10-13', label: 'Tuesday', meals: [{ meal_type: 'dinner', name: 'Fish tacos' }] },
    { date: '2026-10-14', label: 'Wednesday', meals: [{ meal_type: 'dinner', name: 'Risotto' }] },
  ],
  href: '/dashboard/meals',
});

const REQUEST_TITLE = 'Schedule Saturday family plan';
const approvalCard = {
  kind: 'approval',
  title: 'Saturday plan is ready for your OK',
  approval: {
    id: 'appr-9',
    title: REQUEST_TITLE,
    summary: 'Two changes to Saturday.',
    consequences: ['Adds soccer at 9:00 AM Saturday', 'Moves piano to Sunday'],
    domain: 'calendar',
    requestedBy: null,
    agent: 'concierge',
    requestedAt: '2026-10-10T09:30:00Z',
    expiresAt: '2026-10-12T15:00:00Z',
    runId: 'run-1',
    amountCents: null,
    canEdit: false,
    editableFields: [],
    basedOn: { read: ['schedule'], withheld: [] },
  },
} as unknown as ApprovalResultCard;

// Two turns: the older one planned dinners, the newer one asked for an approval.
const MESSAGES: Message[] = [
  { id: 'u1', role: 'user', content: 'Plan dinners for the week' },
  { id: 'a1', role: 'assistant', content: 'Here is the week.', cards: [mealPlan as ResultCard] },
  { id: 'u2', role: 'user', content: 'Book Saturday soccer' },
  { id: 'a2', role: 'assistant', content: 'I need your OK.', cards: [approvalCard as ResultCard] },
];

const pane = (props: Partial<PaneProps> = {}) =>
  render(h.hooks, createElement(ResultPane, { messages: MESSAGES, canDecide: true, ...props }));
const sections = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'section');
const cardBox = (tree: ReactNode, id: string) => nodes(tree).find((node) => node.props['data-card-id'] === id) as Node;
const approve = (tree: ReactNode) => byName(tree, `Approve: ${REQUEST_TITLE}`, 'button');

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  resetHookSlots(h.hooks);
  h.toasts = { success: [], error: [] };
  h.timeZone = 'UTC';
  actions.decideApproval.mockReset();
  actions.editAndApproveApproval.mockReset();
  router.refresh.mockReset();
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('the assistant result pane', () => {
  it('CONTROL-44F4EFDCF57C when the conversation could not load it shows the error in place of the cards, and Try again calls onRetry', async () => {
    const onRetry = vi.fn();
    const tree = pane({ error: 'Could not open that conversation.', onRetry });
    expect(has(tree, 'Could not open that conversation.')).toBe(true);
    // The error replaces the cards entirely.
    expect(sections(tree)).toHaveLength(0);
    expect(has(tree, 'Dinners this week')).toBe(false);

    const buttons = nodes(tree).filter((node) => node.type === 'button');
    expect(buttons).toHaveLength(1);
    const retry = byName(tree, 'Try again', 'button');
    expect(retry).toBe(buttons[0]);
    expect(onRetry).not.toHaveBeenCalled();
    await click(retry);
    expect(onRetry).toHaveBeenCalledTimes(1);

    // Without a retry handler the error still shows, but offers no dead button.
    resetHookSlots(h.hooks);
    const bare = pane({ error: 'Could not open that conversation.' });
    expect(has(bare, 'Could not open that conversation.')).toBe(true);
    expect(allByName(bare, 'Try again')).toHaveLength(0);
  });

  it('CONTROL-878B640375A5 each turn\'s cards render newest first under the request that produced them, and a meal plan card\'s Swap asks Bubaly to swap that day', async () => {
    const onAsk = vi.fn();
    const tree = pane({ onAsk });
    const groups = sections(tree);
    expect(groups).toHaveLength(2);
    // Newest turn first, each section named by its request.
    expect(groups[0].props['aria-label']).toBe('Book Saturday soccer');
    expect(groups[1].props['aria-label']).toBe('Plan dinners for the week');
    const all = text(tree);
    expect(at(all, 'Book Saturday soccer')).toBeLessThan(at(all, 'Plan dinners for the week'));
    expect(text(groups[1])).toContain('Dinners this week');
    expect(text(groups[1])).toContain('Fish tacos');
    expect(cardBox(tree, cardId('a1', 0))).toBeDefined();

    const swaps = allByName(groups[1], 'Swap', 'button');
    expect(swaps).toHaveLength(3);
    expect(swaps[1].props.type).toBe('button');
    await click(swaps[1]);
    expect(onAsk).toHaveBeenCalledTimes(1);
    expect(onAsk).toHaveBeenLastCalledWith("Swap Tuesday's dinner for something else");
    await click(swaps[2]);
    expect(onAsk).toHaveBeenLastCalledWith("Swap Wednesday's dinner for something else");
  });

  it('CONTROL-878B640375A5 the compact (phone) layout reaches the card: the week is shown without follow-up buttons', () => {
    const tree = pane({ compact: true, onAsk: vi.fn() });
    expect(has(tree, 'Dinners this week')).toBe(true);
    expect(allByName(tree, 'Swap', 'button')).toHaveLength(0);
    const article = nodes(tree).filter((node) => node.type === 'article');
    expect(article.length).toBeGreaterThan(0);
    expect(article.every((node) => String(node.props.className).includes('p-3'))).toBe(true);
  });

  it('CONTROL-878B640375A5 an approval card in the pane is decided with Approve, and the screen then shows its outcome in place', async () => {
    let tree = pane();
    const button = approve(tree);
    expect(button.props.type).toBe('button');
    expect(button.props.disabled).toBe(false);

    actions.decideApproval.mockResolvedValue({ ok: true, data: { status: 'approved', summary: 'Approved — Bubaly is on it.', resumedRunId: null } });
    await click(button);
    expect(actions.decideApproval).toHaveBeenCalledTimes(1);
    expect(actions.decideApproval).toHaveBeenCalledWith({ id: 'appr-9', decision: 'approved' });
    expect(h.toasts.success).toEqual(['Approved — Bubaly is on it.']);

    tree = pane();
    expect(allByName(tree, `Approve: ${REQUEST_TITLE}`)).toHaveLength(0);
    expect(has(tree, 'Saturday plan is ready for your OK')).toBe(true);
    expect(has(tree, 'Approved — Bubaly is on it.')).toBe(true);
    // The other turn's card is untouched.
    expect(has(tree, 'Dinners this week')).toBe(true);
  });

  it('CONTROL-878B640375A5 a viewer who may not decide sees the approval card without its decision buttons', () => {
    const tree = pane({ canDecide: false });
    expect(has(tree, REQUEST_TITLE)).toBe(true);
    expect(allByName(tree, `Approve: ${REQUEST_TITLE}`)).toHaveLength(0);
    expect(allByName(tree, `Decline: ${REQUEST_TITLE}`)).toHaveLength(0);
  });

  it('CONTROL-878B640375A5 the card the thread points at is highlighted and scrolled into view; the others are not', () => {
    vi.stubGlobal('CSS', { escape: (value: string) => value.replace(/:/g, '\\:') });
    const target = cardId('a1', 0);
    const other = cardId('a2', 0);
    let tree = pane();
    expect(String(cardBox(tree, target).props.className)).not.toContain('ring-2');

    // Give the pane's root ref an element, as the DOM would after mount.
    const scrollIntoView = vi.fn();
    const querySelector = vi.fn(() => ({ scrollIntoView }));
    const rootDiv = nodes(tree).find((node) => node.type === 'div' && node.props.ref) as Node;
    (rootDiv.props.ref as { current: unknown }).current = { querySelector };

    tree = pane({ highlightId: target });
    expect(String(cardBox(tree, target).props.className)).toContain('ring-2');
    expect(String(cardBox(tree, other).props.className)).not.toContain('ring-2');
    expect(querySelector).toHaveBeenCalledWith('[data-card-id="a1\\:0"]');
    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'center' });
  });

  it('shows the empty state with no cards, and a working placeholder while the first card of a turn streams', () => {
    const empty = pane({ messages: [] });
    expect(has(empty, 'Nothing planned yet')).toBe(true);
    expect(sections(empty)).toHaveLength(0);

    resetHookSlots(h.hooks);
    const streaming = pane({ messages: [...MESSAGES, { id: 'u3', role: 'user', content: 'More' }, { id: 'a3', role: 'assistant', content: '' }], streaming: true });
    const status = nodes(streaming).filter((node) => node.props.role === 'status');
    expect(status).toHaveLength(1);
    expect(sections(streaming)).toHaveLength(2);
  });
});
