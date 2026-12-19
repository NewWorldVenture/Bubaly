// components/ai/cards/approval.tsx — the "approval" result card in the chat
// thread and the workspace result pane. It wraps the shared ApprovalCard (the
// same Decline / Edit / Approve buttons and edit dialog as Home and the inbox)
// and, once the service confirms a decision, replaces it in place with the
// outcome: the card's title, the service's summary and, when the decision
// resumed a run, a "Follow along" link to that run's page.
//
// The REAL ApprovalResultCardView and the REAL ApprovalCard it wraps, rendered
// with tests/helpers/module-harness.tsx. Only module boundaries are replaced:
// the two server actions, the router, toast, the locale provider and the UI
// primitives (plain host elements).
import { existsSync } from 'node:fs';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import type { ApprovalResultCard } from '@/lib/ai/result-cards';
import { allByName, byName, change, click, has, nodes, render, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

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

const { ApprovalResultCardView } = await import('@/components/ai/cards/approval');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const NOW = new Date('2026-10-10T15:00:00Z');
// The card's own title (what the chat says it asked for) differs from the
// request's title, so the outcome is seen to read the CARD's title.
const CARD_TITLE = 'Saturday plan is ready for your OK';
const REQUEST_TITLE = 'Schedule Saturday family plan';

const CARD: ApprovalResultCard = {
  kind: 'approval',
  title: CARD_TITLE,
  approval: {
    id: 'appr-7',
    title: REQUEST_TITLE,
    summary: 'Four changes to Saturday.',
    consequences: ['Adds soccer at 9:00 AM Saturday', 'Reminds Emma to pack her uniform', 'Books the 11:00 AM lane', 'Moves piano to Sunday'],
    domain: 'calendar',
    requestedBy: null,
    agent: 'concierge',
    requestedAt: '2026-10-10T09:30:00Z',
    expiresAt: '2026-10-12T15:00:00Z',
    runId: 'run-1',
    amountCents: 4200,
    canEdit: true,
    editableFields: [{ key: 'title', label: 'Title', value: 'Soccer', type: 'text' }],
    basedOn: { read: ['schedule'], withheld: ['money'] },
  },
} as ApprovalResultCard;

type Props = { card?: ApprovalResultCard; canDecide?: boolean; compact?: boolean; className?: string };
const view = (props: Props = {}) => render(h.hooks, createElement(ApprovalResultCardView, { card: CARD, canDecide: true, ...props }));

const approve = (tree: ReactNode) => byName(tree, `Approve: ${REQUEST_TITLE}`, 'button');
const decline = (tree: ReactNode) => byName(tree, `Decline: ${REQUEST_TITLE}`, 'button');
const article = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'article');
const links = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'a');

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
afterEach(() => { vi.useRealTimers(); });

describe('an approval asked for in chat', () => {
  it('CONTROL-0AE47F1EEC21 the shared approval card is rendered with the card\'s request, decide right, layout and class, and Approve sends the decision for that request', async () => {
    let tree = view({ className: 'chat-card' });
    const cards = article(tree);
    expect(cards).toHaveLength(1);
    expect(String(cards[0].props.className)).toContain('chat-card');
    expect(String(cards[0].props.className)).toContain('p-4');
    expect(text(nodes(tree).find((node) => node.type === 'h3'))).toBe(REQUEST_TITLE);
    // The full layout shows every consequence; the compact one stops at three.
    expect(has(tree, 'Moves piano to Sunday')).toBe(true);
    const button = approve(tree);
    expect(button.props.type).toBe('button');
    expect(button.props.disabled).toBe(false);
    expect(allByName(tree, `Decline: ${REQUEST_TITLE}`, 'button')).toHaveLength(1);
    expect(allByName(tree, `Edit: ${REQUEST_TITLE}`, 'button')).toHaveLength(1);

    actions.decideApproval.mockResolvedValue({ ok: true, data: { status: 'approved', summary: 'Approved — Bubaly is on it.', resumedRunId: null } });
    await click(button);
    expect(actions.decideApproval).toHaveBeenCalledTimes(1);
    expect(actions.decideApproval).toHaveBeenCalledWith({ id: 'appr-7', decision: 'approved' });
    expect(h.toasts.success).toEqual(['Approved — Bubaly is on it.']);
    expect(router.refresh).toHaveBeenCalledTimes(1);

    tree = view({ className: 'chat-card' });
    // The decision replaced the card in place with its outcome.
    expect(article(tree)).toHaveLength(0);
    expect(has(tree, CARD_TITLE)).toBe(true);
    expect(has(tree, 'Approved — Bubaly is on it.')).toBe(true);
    // No run was resumed, so there is nothing to follow.
    expect(links(tree)).toHaveLength(0);
    const outcome = nodes(tree)[0];
    expect(String(outcome.props.className)).toContain('chat-card');
  });

  it('CONTROL-0AE47F1EEC21 the card in the compact chat layout trims the consequences, and a reader who cannot decide sees no buttons', () => {
    let tree = view({ compact: true });
    expect(String(article(tree)[0].props.className)).toContain('p-3');
    expect(has(tree, 'Books the 11:00 AM lane')).toBe(true);
    expect(has(tree, 'Moves piano to Sunday')).toBe(false);

    resetHookSlots(h.hooks);
    tree = view({ canDecide: false });
    expect(nodes(tree).filter((node) => node.type === 'button')).toHaveLength(0);
    expect(has(tree, t('approval.waitingForAParentOrAdult'))).toBe(true);
  });

  it('CONTROL-0AE47F1EEC21 Decline sends a rejection and the outcome reads as declined, not approved', async () => {
    actions.decideApproval.mockResolvedValue({ ok: true, data: { status: 'rejected', summary: 'Declined. Bubaly will not do this.', resumedRunId: null } });
    await click(decline(view()));
    expect(actions.decideApproval).toHaveBeenCalledWith({ id: 'appr-7', decision: 'rejected' });
    const tree = view();
    expect(article(tree)).toHaveLength(0);
    expect(has(tree, 'Declined. Bubaly will not do this.')).toBe(true);
    const badge = nodes(tree).find((node) => node.type === 'span' && String(node.props.className).includes('rounded-xl'))!;
    expect(String(badge.props.className)).toContain('text-muted');
    expect(String(badge.props.className)).not.toContain('text-success');
  });

  it('CONTROL-0AE47F1EEC21 a decision the service refuses keeps the card and its buttons, and shows the error', async () => {
    actions.decideApproval.mockResolvedValue({ ok: false, error: 'Only a parent can decide this.' });
    await click(approve(view()));
    expect(h.toasts.error).toEqual(['Only a parent can decide this.']);
    const tree = view();
    expect(article(tree)).toHaveLength(1);
    expect(approve(tree).props.disabled).toBe(false);
    expect(has(tree, CARD_TITLE)).toBe(false);
  });

  it('CONTROL-0AE47F1EEC21 a vote that still needs a second approver keeps the card on screen rather than calling it decided', async () => {
    actions.decideApproval.mockResolvedValue({ ok: true, data: { status: 'pending', summary: 'Your approval is recorded — one more needed.' } });
    await click(approve(view()));
    expect(h.toasts.success).toEqual(['Your approval is recorded — one more needed.']);
    const tree = view();
    expect(article(tree)).toHaveLength(1);
    expect(links(tree)).toHaveLength(0);
  });

  it('CONTROL-0AE47F1EEC21 Edit, then Save & approve, sends the corrected value and the outcome follows the resumed run', async () => {
    await click(byName(view(), `Edit: ${REQUEST_TITLE}`, 'button'));
    let tree = view();
    const dialog = nodes(tree).find((node) => node.props.role === 'dialog');
    expect(dialog).toBeDefined();
    const wrapper = nodes(tree).find((node) => node.type === 'label' && Array.isArray(node.props.children) && node.props.children[0] === 'Title')!;
    const input = nodes(wrapper.props.children as ReactNode).find((node) => node.type === 'input') as Node;
    expect(input.props.value).toBe('Soccer');
    change(input, 'Swim meet');
    tree = view();
    const formNode = nodes(tree).filter((node) => node.type === 'form').at(-1)!;
    const save = nodes(formNode).find((node) => node.type === 'button' && node.props.type === 'submit')!;
    expect(save).toBeDefined();

    actions.editAndApproveApproval.mockResolvedValue({ ok: true, data: { status: 'modified', resumedRunId: 'run-42' } });
    await (formNode.props.onSubmit as (event: unknown) => Promise<void>)({ preventDefault() {} });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(actions.editAndApproveApproval).toHaveBeenCalledWith({ id: 'appr-7', edits: { title: 'Swim meet' } });

    tree = view();
    expect(article(tree)).toHaveLength(0);
    expect(nodes(tree).filter((node) => node.props.role === 'dialog')).toHaveLength(0);
    expect(has(tree, CARD_TITLE)).toBe(true);
    expect(byName(tree, t('approval.followAlong'), 'a').props.href).toBe('/dashboard/concierge/runs/run-42');
  });

  it('CONTROL-E1EC1409CD35 the Follow along link, shown after an approval resumes a run, is named and opens that run\'s page', async () => {
    let tree = view();
    expect(links(tree)).toHaveLength(0);
    actions.decideApproval.mockResolvedValue({ ok: true, data: { status: 'approved', summary: 'Approved — Bubaly is on it.', resumedRunId: 'run 9/b' } });
    await click(approve(tree));

    tree = view();
    expect(links(tree)).toHaveLength(1);
    const link = byName(tree, t('approval.followAlong'), 'a');
    expect(link).toBe(links(tree)[0]);
    expect(t('approval.followAlong')).toBe('Follow along');
    // The run id is encoded into the run page's path.
    expect(link.props.href).toBe('/dashboard/concierge/runs/run%209%2Fb');
    expect(existsSync('app/(app)/dashboard/concierge/runs/[id]/page.tsx')).toBe(true);
    expect(String(link.props.className)).toContain('focus-ring');
    expect(String(link.props.className)).toContain('coarse:min-h-11');
    // The shield is decoration; the link's name is its words alone.
    const icon = nodes(link).find((node) => typeof node.type !== 'string');
    expect(icon?.props['aria-hidden']).toBe(true);
  });
});
