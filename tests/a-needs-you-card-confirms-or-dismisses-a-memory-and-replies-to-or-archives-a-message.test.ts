// CONTROL sweep, wave 21: components/concierge/needs-you-actions.tsx.
//
// The one-tap decisions on two kinds of "Needs you" card: a memory Bubaly
// inferred gets Confirm / Dismiss (FactSuggestionActions), and a message
// waiting for an answer gets a Reply link and Archive (InboxMessageActions).
// They are rendered here the way a person reaches them, inside the REAL
// "Needs your attention" list (components/concierge/needs-attention.tsx),
// with items built by the real Home mappers. The only boundaries mocked are
// the server action module, the router and the toast.
import { createElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { allByName, byName, click, has, nodes, render, settle, text } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import { factSuggestionToNeed, inboxMessageToNeed } from '@/lib/home/needs-sources';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
type Answer = { ok: true } | { ok: false; error: string };
const boundary = vi.hoisted(() => ({
  confirm: [] as string[],
  dismiss: [] as string[],
  archive: [] as string[],
  answer: { ok: true } as { ok: true } | { ok: false; error: string },
  hold: null as Promise<void> | null,
  throws: false,
  refreshed: 0,
}));

async function reply(): Promise<Answer> {
  if (boundary.hold) await boundary.hold;
  if (boundary.throws) throw new Error('network down');
  return boundary.answer;
}

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => { boundary.refreshed += 1; }, push: () => {} }) }));
vi.mock('@/app/(app)/dashboard/needs-you/actions', () => ({
  confirmFactSuggestionAction: async (id: string) => { boundary.confirm.push(id); return reply(); },
  dismissFactSuggestionAction: async (id: string) => { boundary.dismiss.push(id); return reply(); },
  archiveInboxMessageAction: async (id: string) => { boundary.archive.push(id); return reply(); },
}));
// The other rows of the list are not on screen; their action modules are server-only.
vi.mock('@/app/(app)/dashboard/approvals-actions', () => ({ decideApproval: async () => ({ ok: true }), editAndApproveApproval: async () => ({ ok: true }) }));
vi.mock('@/app/(app)/wallet/actions', () => ({}));
vi.mock('@/lib/family/actions', () => ({}));

const { NeedsAttention } = await import('@/components/concierge/needs-attention');

const SUGGESTION = '00000000-0000-4000-8000-0000000005a1';
const MESSAGE = '00000000-0000-4000-8000-0000000006a1';
const NOW = new Date('2026-12-01T12:00:00Z');

const fact = factSuggestionToNeed({
  id: SUGGESTION, label: 'Dentist', value: 'Dr. Okafor on Elm Street', expires_at: null, created_at: '2026-11-30T10:00:00Z',
} as never, NOW)!;
const message = inboxMessageToNeed({
  id: MESSAGE, direction: 'inbound', from_addr: 'coach@club.example', subject: 'Saturday practice moved',
  ai_summary: null, body: null, ai_intent: 'personal', status: 'new', occurred_at: '2026-11-30T11:00:00Z',
})!;

function show(canDecide = true): ReactNode {
  return render(h.hooks, createElement(NeedsAttention, {
    items: [fact, message], more: 0, headline: '2 things need you', approvals: {}, moneyApprovalKinds: {},
    recommendationBodies: {}, canDecide,
  }));
}

/** The row (li) of the list whose title link names this item. */
function row(tree: ReactNode, title: string) {
  const found = nodes(tree).find((node) => node.type === 'li' && text(node).includes(title));
  if (!found) throw new Error(`no row for ${title}`);
  return found;
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts = { success: [], error: [] };
  boundary.confirm = []; boundary.dismiss = []; boundary.archive = [];
  boundary.answer = { ok: true }; boundary.hold = null; boundary.throws = false; boundary.refreshed = 0;
});

describe('components/concierge/needs-you-actions.tsx — the decisions on a memory card and a message card', () => {
  it('CONTROL-11241C3F90B8 Confirm saves the inferred memory for that suggestion and the card then says it was saved', async () => {
    const tree = show();
    const card = row(tree, 'Dentist: Dr. Okafor on Elm Street');
    const confirm = byName(card, 'Confirm', 'button');
    expect(confirm.props.type).toBe('button');
    expect(confirm.props.disabled).toBe(false);

    await click(confirm);

    expect(boundary.confirm).toEqual([SUGGESTION]);
    expect(boundary.dismiss).toEqual([]);
    expect(boundary.archive).toEqual([]);
    expect(h.toasts.success).toEqual(['Saved to family memory']);
    expect(h.toasts.error).toEqual([]);
    expect(boundary.refreshed).toBe(1);
    const after = show();
    const afterCard = row(after, 'Dentist: Dr. Okafor on Elm Street');
    expect(allByName(afterCard, 'Confirm', 'button')).toHaveLength(0);
    expect(allByName(afterCard, 'Dismiss', 'button')).toHaveLength(0);
    expect(has(afterCard, 'Saved to family memory')).toBe(true);
    // The message card beside it is untouched.
    expect(allByName(row(after, 'Saturday practice moved'), 'Archive', 'button')).toHaveLength(1);
  });

  it('CONTROL-11241C3F90B8 CONTROL-B54BC2B6C31B while a decision is in flight both memory buttons are disabled and the tapped one spins', async () => {
    let release!: () => void;
    boundary.hold = new Promise<void>((resolve) => { release = resolve; });
    const confirm = byName(row(show(), 'Dentist'), 'Confirm', 'button');
    const pending = click(confirm);
    await settle();

    const during = row(show(), 'Dentist');
    const buttons = nodes(during).filter((node) => node.type === 'button');
    expect(buttons).toHaveLength(2);
    expect(buttons.every((button) => button.props.disabled === true)).toBe(true);
    const spinning = (button: (typeof buttons)[number]) => nodes(button).some((node) => String(node.props.className ?? '').includes('animate-spin'));
    expect(spinning(byName(during, 'Confirm', 'button'))).toBe(true);
    expect(spinning(byName(during, 'Dismiss', 'button'))).toBe(false);

    release();
    await pending;
    expect(boundary.confirm).toEqual([SUGGESTION]);
    expect(has(row(show(), 'Dentist'), 'Saved to family memory')).toBe(true);
  });

  it('CONTROL-B54BC2B6C31B Dismiss dismisses that suggestion and the card then says it was dismissed', async () => {
    const card = row(show(), 'Dentist');
    const dismiss = byName(card, 'Dismiss', 'button');
    expect(dismiss.props.type).toBe('button');
    expect(dismiss.props.disabled).toBe(false);

    await click(dismiss);

    expect(boundary.dismiss).toEqual([SUGGESTION]);
    expect(boundary.confirm).toEqual([]);
    expect(h.toasts.success).toEqual(['Dismissed']);
    expect(boundary.refreshed).toBe(1);
    const after = row(show(), 'Dentist');
    expect(allByName(after, 'Dismiss', 'button')).toHaveLength(0);
    expect(allByName(after, 'Confirm', 'button')).toHaveLength(0);
    expect(has(after, 'Dismissed')).toBe(true);
  });

  it('CONTROL-11241C3F90B8 CONTROL-B54BC2B6C31B a refusal from the server is said and the buttons stay for another try; a blank refusal or a thrown call says the fallback', async () => {
    boundary.answer = { ok: false, error: 'Only a parent or adult can decide this.' };
    await click(byName(row(show(), 'Dentist'), 'Confirm', 'button'));
    expect(h.toasts.error).toEqual(['Only a parent or adult can decide this.']);
    expect(h.toasts.success).toEqual([]);
    expect(boundary.refreshed).toBe(0);
    let card = row(show(), 'Dentist');
    expect(byName(card, 'Confirm', 'button').props.disabled).toBe(false);
    expect(byName(card, 'Dismiss', 'button').props.disabled).toBe(false);

    boundary.answer = { ok: false, error: '' };
    await click(byName(card, 'Dismiss', 'button'));
    expect(h.toasts.error.at(-1)).toBe('Could not update that memory. Please try again.');

    boundary.throws = true;
    card = row(show(), 'Dentist');
    await click(byName(card, 'Confirm', 'button'));
    expect(h.toasts.error.at(-1)).toBe('Could not update that memory. Please try again.');
    expect(h.toasts.error).toHaveLength(3);
    expect(boundary.confirm).toEqual([SUGGESTION, SUGGESTION]);
    expect(boundary.dismiss).toEqual([SUGGESTION]);
    expect(allByName(row(show(), 'Dentist'), 'Confirm', 'button')).toHaveLength(1);
  });

  it('CONTROL-02474F45D76F Reply is a named link to that message in the Contact Center, and it writes nothing', () => {
    const card = row(show(), 'Saturday practice moved');
    const replyLink = byName(card, 'Reply', 'a');
    expect(replyLink.props.href).toBe(`/dashboard/contact-center#inbox-message-${MESSAGE}`);
    expect(replyLink.props.onClick).toBeUndefined();
    expect(nodes(replyLink).filter((node) => node.type === 'button')).toHaveLength(0);
    expect(boundary.archive).toEqual([]);
  });

  it('CONTROL-E3C7882B4C38 Archive archives that message and the card then says it was archived', async () => {
    const card = row(show(), 'Saturday practice moved');
    const archive = byName(card, 'Archive', 'button');
    expect(archive.props.type).toBe('button');
    expect(archive.props.disabled).toBe(false);

    await click(archive);

    expect(boundary.archive).toEqual([MESSAGE]);
    expect(boundary.confirm).toEqual([]);
    expect(h.toasts.success).toEqual(['Archived']);
    expect(boundary.refreshed).toBe(1);
    const after = row(show(), 'Saturday practice moved');
    expect(allByName(after, 'Archive', 'button')).toHaveLength(0);
    expect(allByName(after, 'Reply', 'a')).toHaveLength(0);
    expect(has(after, 'Archived')).toBe(true);
  });

  it('CONTROL-E3C7882B4C38 a failed archive says why with the message fallback and keeps the Archive button', async () => {
    boundary.answer = { ok: false, error: '' };
    await click(byName(row(show(), 'Saturday practice moved'), 'Archive', 'button'));
    expect(boundary.archive).toEqual([MESSAGE]);
    expect(h.toasts.error).toEqual(['Could not update that message. Please try again.']);
    expect(boundary.refreshed).toBe(0);
    expect(byName(row(show(), 'Saturday practice moved'), 'Archive', 'button').props.disabled).toBe(false);
  });

  it('CONTROL-11241C3F90B8 CONTROL-B54BC2B6C31B CONTROL-02474F45D76F CONTROL-E3C7882B4C38 someone who cannot decide reads both cards and is offered none of the decisions', () => {
    const tree = show(false);
    expect(has(tree, 'Dentist: Dr. Okafor on Elm Street')).toBe(true);
    expect(has(tree, 'Saturday practice moved')).toBe(true);
    for (const name of ['Confirm', 'Dismiss', 'Archive']) expect(allByName(tree, name, 'button')).toHaveLength(0);
    expect(allByName(tree, 'Reply', 'a')).toHaveLength(0);
  });
});
