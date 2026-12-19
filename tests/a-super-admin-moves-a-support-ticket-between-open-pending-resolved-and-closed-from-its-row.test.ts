// components/admin/ticket-status-control.tsx — the status picker on each ticket
// of /admin/support (app/(app)/admin/support/page.tsx renders one per row). It
// is a single <select>: picking a status shows it at once, calls
// adminUpdateTicketStatusAction(ticketId, status) (super-admin only:
// assertSuperAdmin is the action's first line), then toasts "Marked <status>"
// and refreshes the page, or puts the old status back and shows the server's
// refusal.
//
// The REAL TicketStatusControl, rendered with tests/helpers/module-harness.tsx.
// Only module boundaries are replaced: the server action, the router, the
// toast, the locale provider (the real en-US catalogue) and React's hooks
// (slots). useTransition is modelled the way React 19 runs an async action:
// pending from the pick until the action settles, and a rejection leaves the
// transition for the error boundary (`escaped` here).
//
// Three faults this file was written against, each with a case that failed
// before its fix: a save that threw was lost (no message, the unsaved status
// left on screen); the picker never showed a status the server sent after the
// first render; and CSS `capitalize` re-cased the translated labels.
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { change, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import { translate } from '@/lib/i18n/translate';
import frFR from '@/lib/i18n/messages/fr-FR.json';
import itIT from '@/lib/i18n/messages/it-IT.json';
import nlNL from '@/lib/i18n/messages/nl-NL.json';

type Status = 'open' | 'pending' | 'resolved' | 'closed';
type Answer = { ok: true } | { ok: false; error: string };

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const actions = vi.hoisted(() => ({
  adminUpdateTicketStatusAction: vi.fn<(ticketId: string, status: string) => Promise<{ ok: true } | { ok: false; error: string }>>(),
}));
const router = vi.hoisted(() => ({ refresh: vi.fn<() => void>() }));
const escaped = vi.hoisted(() => [] as unknown[]);

vi.mock('react', async (original) => {
  const react = (await import('./helpers/hook-slots')).withHookSlots(await original<typeof import('react')>(), h.hooks);
  return {
    ...react,
    useTransition: () => {
      const [pending, setPending] = react.useState(false);
      return [pending, (run: () => unknown) => {
        setPending(true);
        void Promise.resolve().then(run).catch((error: unknown) => { escaped.push(error); }).finally(() => setPending(false));
      }];
    },
  };
});
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/app/(app)/admin/actions', () => actions);

const { TicketStatusControl } = await import('@/components/admin/ticket-status-control');

const TICKET = 'ticket-4c1e';
/** The ticket's row as the page renders it, holding the status the server sent. */
const row = (status: Status) => render(h.hooks, createElement(TicketStatusControl, { ticketId: TICKET, status }));

/** The one control of the row: its status picker. */
function picker(tree: ReturnType<typeof row>): Node {
  const selects = nodes(tree).filter((node) => node.type === 'select');
  expect(selects).toHaveLength(1);
  expect(nodes(tree).filter((node) => node.type === 'button' || node.type === 'input')).toHaveLength(0);
  return selects[0];
}
const options = (select: Node) => nodes(select.props.children as Node[]).filter((node) => node.type === 'option');

/** An action that answers when the test says so. */
function held() {
  let answer!: (value: Answer) => void;
  actions.adminUpdateTicketStatusAction.mockImplementationOnce(() => new Promise<Answer>((resolve) => { answer = resolve; }));
  return { answer: (value: Answer) => answer(value) };
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  actions.adminUpdateTicketStatusAction.mockReset().mockResolvedValue({ ok: true });
  router.refresh.mockReset();
  escaped.length = 0;
  h.toasts.success.length = 0;
  h.toasts.error.length = 0;
});

describe('the status picker on a support ticket', () => {
  it('CONTROL-7A611F3F27D7 is one select named "Ticket status" showing the ticket\'s status and offering the four statuses in order', () => {
    const select = picker(row('pending'));
    expect(select.props['aria-label']).toBe('Ticket status');
    expect(select.props.value).toBe('pending');
    expect(select.props.disabled).toBe(false);
    expect(options(select).map((option) => [option.props.value, text(option)])).toEqual([
      ['open', 'Open'], ['pending', 'Pending'], ['resolved', 'Resolved'], ['closed', 'Closed'],
    ]);
    // Rendering asks the server for nothing.
    expect(actions.adminUpdateTicketStatusAction).not.toHaveBeenCalled();
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it('CONTROL-7A611F3F27D7 picking a status saves it for that ticket, shows it, says "Marked Resolved" and refreshes the page', async () => {
    let select = picker(row('open'));
    expect(select.props.value).toBe('open');

    change(select, 'resolved');
    await settle();

    expect(actions.adminUpdateTicketStatusAction).toHaveBeenCalledTimes(1);
    expect(actions.adminUpdateTicketStatusAction).toHaveBeenCalledWith(TICKET, 'resolved');
    expect(h.toasts.success).toEqual(['Marked Resolved']);
    expect(h.toasts.error).toEqual([]);
    expect(router.refresh).toHaveBeenCalledTimes(1);
    expect(escaped).toEqual([]);

    // The screen, before the refreshed page arrives and after it has.
    select = picker(row('open'));
    expect(select.props.value).toBe('resolved');
    expect(select.props.disabled).toBe(false);
    select = picker(row('resolved'));
    expect(select.props.value).toBe('resolved');
  });

  it('CONTROL-7A611F3F27D7 each of the four statuses is sent as picked and named in its own toast', async () => {
    const picks: [Status, Status, string][] = [
      ['closed', 'open', 'Marked Open'],
      ['open', 'pending', 'Marked Pending'],
      ['open', 'resolved', 'Marked Resolved'],
      ['open', 'closed', 'Marked Closed'],
    ];
    expect(picks).toHaveLength(4);
    for (const [from, to, toast] of picks) {
      resetHookSlots(h.hooks);
      actions.adminUpdateTicketStatusAction.mockClear();
      h.toasts.success.length = 0;

      change(picker(row(from)), to);
      await settle();

      expect(actions.adminUpdateTicketStatusAction.mock.calls).toEqual([[TICKET, to]]);
      expect(h.toasts.success).toEqual([toast]);
      expect(picker(row(from)).props.value).toBe(to);
    }
    expect(h.toasts.error).toEqual([]);
  });

  it('CONTROL-7A611F3F27D7 the picker shows the new status and is disabled while the save is in flight, then is free again', async () => {
    const save = held();
    let select = picker(row('open'));

    change(select, 'pending');
    await settle();

    select = picker(row('open'));
    expect(actions.adminUpdateTicketStatusAction).toHaveBeenCalledWith(TICKET, 'pending');
    expect(select.props.value).toBe('pending');
    expect(select.props.disabled).toBe(true);
    // Nothing is claimed before the server answers.
    expect(h.toasts.success).toEqual([]);
    expect(router.refresh).not.toHaveBeenCalled();

    save.answer({ ok: true });
    await settle();

    select = picker(row('open'));
    expect(select.props.disabled).toBe(false);
    expect(select.props.value).toBe('pending');
    expect(h.toasts.success).toEqual(['Marked Pending']);
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it('CONTROL-7A611F3F27D7 a refused save puts the old status back, shows the server\'s reason and claims nothing', async () => {
    const save = held();
    let select = picker(row('pending'));

    change(select, 'closed');
    await settle();
    expect(picker(row('pending')).props.value).toBe('closed');

    save.answer({ ok: false, error: 'Could not update that support ticket.' });
    await settle();

    select = picker(row('pending'));
    expect(actions.adminUpdateTicketStatusAction.mock.calls).toEqual([[TICKET, 'closed']]);
    expect(select.props.value).toBe('pending');
    expect(select.props.disabled).toBe(false);
    expect(h.toasts.error).toEqual(['Could not update that support ticket.']);
    expect(h.toasts.success).toEqual([]);
    expect(router.refresh).not.toHaveBeenCalled();
    expect(escaped).toEqual([]);

    // The picker still works: the next pick is sent, and lands.
    change(select, 'resolved');
    await settle();
    expect(actions.adminUpdateTicketStatusAction.mock.calls).toEqual([[TICKET, 'closed'], [TICKET, 'resolved']]);
    expect(picker(row('pending')).props.value).toBe('resolved');
    expect(h.toasts.success).toEqual(['Marked Resolved']);
  });

  it('CONTROL-7A611F3F27D7 a save that never reaches the server puts the old status back, says so and frees the picker', async () => {
    const dropped = new TypeError('Failed to fetch');
    actions.adminUpdateTicketStatusAction.mockReset().mockRejectedValue(dropped);
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    let select = picker(row('open'));

    change(select, 'resolved');
    await settle();

    select = picker(row('open'));
    expect(actions.adminUpdateTicketStatusAction.mock.calls).toEqual([[TICKET, 'resolved']]);
    // Nothing was saved, so the row must not say "Resolved".
    expect(select.props.value).toBe('open');
    expect(select.props.disabled).toBe(false);
    expect(h.toasts.error).toEqual(['Could not update that support ticket.']);
    expect(h.toasts.success).toEqual([]);
    expect(router.refresh).not.toHaveBeenCalled();
    // The failure is handled in the row, not thrown at the route error page,
    // and the cause is kept for whoever reads the console.
    expect(escaped).toEqual([]);
    expect(logged).toHaveBeenCalledWith('[admin/support] ticket status update failed', dropped);
    logged.mockRestore();

    // Back online, the same pick goes through.
    actions.adminUpdateTicketStatusAction.mockReset().mockResolvedValue({ ok: true });
    change(select, 'resolved');
    await settle();
    expect(actions.adminUpdateTicketStatusAction.mock.calls).toEqual([[TICKET, 'resolved']]);
    expect(picker(row('open')).props.value).toBe('resolved');
    expect(h.toasts.success).toEqual(['Marked Resolved']);
  });

  it('CONTROL-7A611F3F27D7 a status the server sends after a refresh replaces the one on screen, and an old pick does not come back', async () => {
    // Another admin resolved the ticket; the refreshed page says so.
    expect(picker(row('open')).props.value).toBe('open');
    expect(picker(row('resolved')).props.value).toBe('resolved');

    // This admin moves it to pending; the page comes back holding pending.
    change(picker(row('resolved')), 'pending');
    await settle();
    expect(actions.adminUpdateTicketStatusAction.mock.calls).toEqual([[TICKET, 'pending']]);
    expect(picker(row('resolved')).props.value).toBe('pending');
    expect(picker(row('pending')).props.value).toBe('pending');

    // Someone closes it, then someone sets it back to resolved: the row
    // follows the server each time, and the earlier "pending over resolved"
    // pick is not replayed.
    expect(picker(row('closed')).props.value).toBe('closed');
    expect(picker(row('resolved')).props.value).toBe('resolved');
    expect(actions.adminUpdateTicketStatusAction).toHaveBeenCalledTimes(1);
  });

  it('CONTROL-7A611F3F27D7 a refused second pick goes back to the status the first pick saved, not to the one the page loaded with', async () => {
    // Saved as pending; the refreshed page has not arrived yet (still 'open').
    change(picker(row('open')), 'pending');
    await settle();
    expect(picker(row('open')).props.value).toBe('pending');

    actions.adminUpdateTicketStatusAction.mockResolvedValueOnce({ ok: false, error: 'Could not update that support ticket.' });
    change(picker(row('open')), 'closed');
    await settle();

    expect(actions.adminUpdateTicketStatusAction.mock.calls).toEqual([[TICKET, 'pending'], [TICKET, 'closed']]);
    expect(h.toasts.error).toEqual(['Could not update that support ticket.']);
    expect(picker(row('open')).props.value).toBe('pending');
  });

  it('CONTROL-7A611F3F27D7 the status labels are shown as each language writes them, not re-capitalised by CSS', () => {
    // These are the labels `text-transform: capitalize` would spoil
    // ("En Attente", "In Attesa", "In Behandeling").
    expect(translate(frFR, 'ticketStatusControl.statusPending')).toBe('En attente');
    expect(translate(itIT, 'ticketStatusControl.statusPending')).toBe('In attesa');
    expect(translate(nlNL, 'ticketStatusControl.statusPending')).toBe('In behandeling');

    const select = picker(row('pending'));
    const classes = String(select.props.className).split(/\s+/);
    expect(classes).toContain('text-xs');
    expect(classes).not.toContain('capitalize');
    expect(classes).not.toContain('uppercase');
    for (const option of options(select)) expect(option.props.className).toBeUndefined();
  });
});
