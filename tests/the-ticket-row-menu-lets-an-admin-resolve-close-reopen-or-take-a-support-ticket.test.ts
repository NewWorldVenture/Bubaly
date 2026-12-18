// components/admin/ticket-row-actions.tsx — the "More actions" disclosure on
// every row of /admin/support-tickets. It opens a panel whose buttons resolve,
// close, reopen or assign the ticket to the admin who pressed it; a click away
// or Escape closes it again.
//
// The REAL TicketRowActions, rendered with tests/helpers/module-harness.tsx,
// and the REAL server actions behind it (app/(app)/admin/support-tickets/
// actions.ts) — wrapped in spies so the call is visible — writing to an
// InMemorySupabase. Only module boundaries are replaced: React's hooks, the
// locale provider, the toast, Next's revalidatePath, the server translations,
// the service client and the super-admin gate. `useDismissOnEscape` is real; it
// listens on a minimal `document` this file provides, since the suite has no DOM.
import { createElement } from 'react';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { createInMemorySupabase } from './helpers/in-memory-supabase';
import { allByName, byName, click, nodes, render, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const gate = vi.hoisted(() => ({
  answer: { status: 'allowed' } as Record<string, unknown>,
}));
const revalidatePath = vi.hoisted(() => vi.fn());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('next/cache', () => ({ revalidatePath }));
vi.mock('@/lib/i18n/server', async () => {
  const { SOURCE_MESSAGES: messages } = await import('@/lib/i18n/messages');
  const { translate: tr } = await import('@/lib/i18n/translate');
  return { getTranslations: async () => (key: string, params?: Record<string, string | number>) => tr(messages, key, params) };
});
vi.mock('@/lib/supabase/server', () => ({ createServiceClient: () => h.db }));
vi.mock('@/lib/auth/super-admin-gate', () => ({ superAdminGate: async () => gate.answer }));
vi.mock('@/app/(app)/admin/support-tickets/actions', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/app/(app)/admin/support-tickets/actions')>();
  return {
    ...real,
    resolveTicketAction: vi.fn(real.resolveTicketAction),
    closeTicketAction: vi.fn(real.closeTicketAction),
    reopenTicketAction: vi.fn(real.reopenTicketAction),
    assignTicketToMeAction: vi.fn(real.assignTicketToMeAction),
  };
});

const { TicketRowActions } = await import('@/components/admin/ticket-row-actions');
const actions = await import('@/app/(app)/admin/support-tickets/actions');
const resolveTicketAction = vi.mocked(actions.resolveTicketAction);
const closeTicketAction = vi.mocked(actions.closeTicketAction);
const reopenTicketAction = vi.mocked(actions.reopenTicketAction);
const assignTicketToMeAction = vi.mocked(actions.assignTicketToMeAction);

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);

// The document `useDismissOnEscape` listens on.
type KeyListener = (event: { key: string }) => void;
const listeners = new Set<KeyListener>();
const hadDocument = 'document' in globalThis;
const previousDocument = (globalThis as { document?: unknown }).document;
(globalThis as { document?: unknown }).document = {
  addEventListener: (type: string, listener: KeyListener) => { if (type === 'keydown') listeners.add(listener); },
  removeEventListener: (type: string, listener: KeyListener) => { if (type === 'keydown') listeners.delete(listener); },
};
afterAll(() => {
  if (hadDocument) (globalThis as { document?: unknown }).document = previousDocument;
  else delete (globalThis as { document?: unknown }).document;
});
const press = (key: string) => { for (const listener of [...listeners]) listener({ key }); };

const ADMIN = { id: 'admin-9', email: 'grace@example.test', user_metadata: { full_name: 'Grace Hopper' } };
const TICKET = 'tkt-7';
let db: ReturnType<typeof createInMemorySupabase>;

function row() {
  const found = db.table('support_tickets').find((r) => r.id === TICKET);
  if (!found) throw new Error('ticket row missing');
  return found;
}

function seed(status: string) {
  db.table('support_tickets').push(
    { id: TICKET, status, resolved_at: status === 'resolved' ? '2026-12-01T10:00:00.000Z' : null, closed_at: status === 'closed' ? '2026-12-02T10:00:00.000Z' : null, assigned_agent_id: null, assigned_agent_name: null },
    { id: 'tkt-other', status: 'open', resolved_at: null, closed_at: null, assigned_agent_id: null, assigned_agent_name: null },
  );
}

/** The row's actions as the page renders them, for the ticket's CURRENT status. */
const view = (status: string) => render(h.hooks, createElement(TicketRowActions, { ticketId: TICKET, status }));
const trigger = (tree: ReturnType<typeof view>) => byName(tree, t('a11y.moreActions'), 'button');
const panel = (tree: ReturnType<typeof view>) => nodes(tree).filter((n) => n.type === 'div' && n.props.role === 'group');
const backdrop = (tree: ReturnType<typeof view>) => nodes(tree).filter((n) => n.type === 'div' && n.props['aria-hidden'] === 'true');
const LABELS = ['ticketRowActions.markResolved', 'ticketRowActions.closeTicket', 'ticketRowActions.reopen', 'ticketRowActions.assignToMe'].map((key) => t(key));
/** The panel's buttons, in order, by their accessible names. */
const names = (tree: ReturnType<typeof view>) => panel(tree).flatMap((p) => nodes(p).filter((n) => n.type === 'button'))
  .map((button: Node) => LABELS.find((name) => allByName([button], name).length === 1) ?? '?');

/** Open the panel; the tree comes back boxed, since awaiting a ReactNode would unwrap its Promise member. */
async function open(status: string): Promise<{ tree: ReturnType<typeof view> }> {
  await click(trigger(view(status)));
  const tree = view(status);
  expect(panel(tree)).toHaveLength(1);
  return { tree };
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  listeners.clear();
  h.toasts.success = [];
  h.toasts.error = [];
  db = createInMemorySupabase();
  h.db = db;
  gate.answer = { status: 'allowed', user: ADMIN };
  revalidatePath.mockReset();
  resolveTicketAction.mockClear();
  closeTicketAction.mockClear();
  reopenTicketAction.mockClear();
  assignTicketToMeAction.mockClear();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('the ticket row menu', () => {
  it('CONTROL-45C0952F9C27 the More actions button opens and closes the panel it controls, and Escape closes it back onto the button', async () => {
    seed('open');
    let tree = view('open');
    const button = trigger(tree);
    expect(button.props['aria-expanded']).toBe(false);
    expect(button.props['aria-controls']).toBeUndefined();
    expect(button.props.disabled).toBe(false);
    expect(panel(tree)).toHaveLength(0);

    await click(button);
    tree = view('open');
    const opened = trigger(tree);
    expect(opened.props['aria-expanded']).toBe(true);
    const [group] = panel(tree);
    expect(group.props['aria-label']).toBe('More actions');
    expect(opened.props['aria-controls']).toBe(group.props.id);
    expect(names(tree)).toEqual(['Mark Resolved', 'Close Ticket', 'Assign to me']);

    // Escape closes it and focus goes back to the button. (The harness runs
    // effects but not their cleanups, so this is checked on the first open.)
    expect(listeners.size).toBe(1);
    const focus = vi.fn();
    (opened.props.ref as { current: unknown }).current = { focus };
    press('Tab');
    expect(panel(view('open'))).toHaveLength(1);
    expect(focus).not.toHaveBeenCalled();
    press('Escape');
    tree = view('open');
    expect(panel(tree)).toHaveLength(0);
    expect(trigger(tree).props['aria-expanded']).toBe(false);
    expect(focus).toHaveBeenCalledTimes(1);

    // The same button opens it, and closes it again.
    await click(trigger(tree));
    tree = view('open');
    expect(panel(tree)).toHaveLength(1);
    await click(trigger(tree));
    tree = view('open');
    expect(panel(tree)).toHaveLength(0);
    expect(trigger(tree).props['aria-expanded']).toBe(false);

    // Opening the menu changes nothing on the ticket.
    expect(resolveTicketAction).not.toHaveBeenCalled();
    expect(row().status).toBe('open');
  });

  it('CONTROL-4B493675E398 a click outside the panel closes it without touching the ticket', async () => {
    seed('in_progress');
    let tree = (await open('in_progress')).tree;
    const [away] = backdrop(tree);
    expect(away.props.className).toContain('fixed inset-0');
    await click(away);
    tree = view('in_progress');
    expect(panel(tree)).toHaveLength(0);
    expect(backdrop(tree)).toHaveLength(0);
    expect(trigger(tree).props['aria-expanded']).toBe(false);
    for (const fn of [resolveTicketAction, closeTicketAction, reopenTicketAction, assignTicketToMeAction]) expect(fn).not.toHaveBeenCalled();
    expect(row().status).toBe('in_progress');
    expect(h.toasts.success).toEqual([]);
  });

  it('CONTROL-244042C33861 Mark Resolved resolves this ticket, says so, closes the menu, and the refreshed row offers Reopen instead', async () => {
    seed('open');
    let tree = (await open('open')).tree;
    const resolve = byName(tree, 'Mark Resolved', 'button');
    await click(resolve);

    expect(resolveTicketAction).toHaveBeenCalledTimes(1);
    expect(resolveTicketAction).toHaveBeenCalledWith(TICKET);
    expect(row().status).toBe('resolved');
    expect(typeof row().resolved_at).toBe('string');
    expect(db.table('support_tickets').find((r) => r.id === 'tkt-other')?.status).toBe('open');
    expect(revalidatePath).toHaveBeenCalledWith('/admin/support-tickets');
    expect(h.toasts.success).toEqual(['Ticket status updated.']);
    expect(h.toasts.error).toEqual([]);
    expect(panel(view('open'))).toHaveLength(0);

    // The page re-renders the row from the revalidated read.
    tree = (await open(String(row().status))).tree;
    expect(names(tree)).toEqual(['Close Ticket', 'Reopen', 'Assign to me']);
    expect(allByName(tree, 'Mark Resolved')).toHaveLength(0);
  });

  it('CONTROL-244042C33861 Mark Resolved refused by the admin gate shows why, keeps the menu open and leaves the ticket as it was', async () => {
    seed('pending');
    gate.answer = { status: 'forbidden' };
    const tree = (await open('pending')).tree;
    await click(byName(tree, 'Mark Resolved', 'button'));
    expect(resolveTicketAction).toHaveBeenCalledWith(TICKET);
    expect(h.toasts.error).toEqual(['Not authorized.']);
    expect(h.toasts.success).toEqual([]);
    expect(row().status).toBe('pending');
    expect(revalidatePath).not.toHaveBeenCalled();
    expect(panel(view('pending'))).toHaveLength(1);
  });

  it('CONTROL-341BC7E947DF Close Ticket closes a resolved ticket, and the refreshed row offers only Reopen and Assign to me', async () => {
    seed('resolved');
    let tree = (await open('resolved')).tree;
    expect(names(tree)).toEqual(['Close Ticket', 'Reopen', 'Assign to me']);
    await click(byName(tree, 'Close Ticket', 'button'));

    expect(closeTicketAction).toHaveBeenCalledTimes(1);
    expect(closeTicketAction).toHaveBeenCalledWith(TICKET);
    expect(row().status).toBe('closed');
    expect(typeof row().closed_at).toBe('string');
    expect(revalidatePath).toHaveBeenCalledWith('/admin/support-tickets');
    expect(h.toasts.success).toEqual(['Ticket status updated.']);
    expect(panel(view('resolved'))).toHaveLength(0);

    tree = (await open(String(row().status))).tree;
    expect(names(tree)).toEqual(['Reopen', 'Assign to me']);
  });

  it('CONTROL-341BC7E947DF Close Ticket that throws on the way says it could not update the ticket', async () => {
    seed('open');
    closeTicketAction.mockRejectedValueOnce(new Error('network down'));
    const tree = (await open('open')).tree;
    await click(byName(tree, 'Close Ticket', 'button'));
    expect(closeTicketAction).toHaveBeenCalledWith(TICKET);
    expect(h.toasts.error).toEqual(['Could not update that ticket. Please try again.']);
    expect(h.toasts.success).toEqual([]);
    expect(row().status).toBe('open');
    expect(panel(view('open'))).toHaveLength(1);
  });

  it('CONTROL-E6D20602CDFF Reopen puts a closed ticket back to open, clears its resolved and closed stamps, and the refreshed row offers Resolve and Close again', async () => {
    seed('closed');
    let tree = (await open('closed')).tree;
    expect(names(tree)).toEqual(['Reopen', 'Assign to me']);
    await click(byName(tree, 'Reopen', 'button'));

    expect(reopenTicketAction).toHaveBeenCalledTimes(1);
    expect(reopenTicketAction).toHaveBeenCalledWith(TICKET);
    expect(row()).toMatchObject({ status: 'open', resolved_at: null, closed_at: null });
    expect(revalidatePath).toHaveBeenCalledWith('/admin/support-tickets');
    expect(h.toasts.success).toEqual(['Ticket status updated.']);
    expect(panel(view('closed'))).toHaveLength(0);

    tree = (await open(String(row().status))).tree;
    expect(names(tree)).toEqual(['Mark Resolved', 'Close Ticket', 'Assign to me']);
  });

  it('CONTROL-E6D20602CDFF Reopen of a ticket that no longer exists says so', async () => {
    seed('resolved');
    db.table('support_tickets').splice(0, 1);
    const tree = (await open('resolved')).tree;
    await click(byName(tree, 'Reopen', 'button'));
    expect(reopenTicketAction).toHaveBeenCalledWith(TICKET);
    expect(h.toasts.error).toEqual(['Ticket not found.']);
    expect(h.toasts.success).toEqual([]);
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it('CONTROL-AD1B4B649C10 Assign to me assigns the ticket to the admin who pressed it, by id and name', async () => {
    seed('open');
    const tree = (await open('open')).tree;
    const assign = byName(tree, 'Assign to me', 'button');
    await click(assign);

    expect(assignTicketToMeAction).toHaveBeenCalledTimes(1);
    expect(assignTicketToMeAction).toHaveBeenCalledWith(TICKET);
    expect(row()).toMatchObject({ assigned_agent_id: 'admin-9', assigned_agent_name: 'Grace Hopper', status: 'open' });
    expect(db.table('support_tickets').find((r) => r.id === 'tkt-other')?.assigned_agent_id).toBeNull();
    expect(revalidatePath).toHaveBeenCalledWith('/admin/support-tickets');
    expect(h.toasts.success).toEqual(['Ticket status updated.']);
    expect(panel(view('open'))).toHaveLength(0);
  });

  it('CONTROL-AD1B4B649C10 Assign to me that fails without a reason falls back to the generic message', async () => {
    seed('closed');
    assignTicketToMeAction.mockResolvedValueOnce({ ok: false } as unknown as Awaited<ReturnType<typeof actions.assignTicketToMeAction>>);
    const tree = (await open('closed')).tree;
    await click(byName(tree, 'Assign to me', 'button'));
    expect(assignTicketToMeAction).toHaveBeenCalledWith(TICKET);
    expect(h.toasts.error).toEqual(['Could not update that ticket. Please try again.']);
    expect(row().assigned_agent_id).toBeNull();
    expect(panel(view('closed'))).toHaveLength(1);
  });
});
