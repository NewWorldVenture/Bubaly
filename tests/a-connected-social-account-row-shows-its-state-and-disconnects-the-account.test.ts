// components/social/account-row.tsx: one connected social account on the
// accounts page (and in the list a family without Social is left with), with
// its Disconnect button.
//
// The REAL AccountRow, with its real badge, platform dot and date formatter, on
// hook slots. Only the module boundaries are replaced: the server action, the
// toast, the confirmation and the locale provider (the real en-US catalogue).
// `useTransition` is given a pending flag that holds until the action settles,
// as React's does, so the busy state can be read mid-flight.
import { createElement } from 'react';
import { Loader2, Unplug } from 'lucide-react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { allByName, byName, click, has, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';
import type { ConfirmRequest } from '@/components/ui/confirm';

type Result = { ok: boolean; error?: string };

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const io = vi.hoisted(() => ({
  pending: false,
  calls: [] as string[],
  answer: (async () => ({ ok: true })) as (id: string) => Promise<{ ok: boolean; error?: string }>,
  asked: [] as { title: string; body?: string; confirmLabel?: string; destructive?: boolean }[],
  proceed: true,
}));

vi.mock('react', async (original) => {
  const slots = (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks);
  return {
    ...slots,
    useTransition: () => [io.pending, (run: () => unknown) => {
      io.pending = true;
      return Promise.resolve(run()).finally(() => { io.pending = false; });
    }],
  };
});
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/confirm', () => ({
  useConfirm: () => async (request: ConfirmRequest) => { io.asked.push(request); return io.proceed; },
}));
vi.mock('@/app/(app)/dashboard/social/actions', () => ({
  disconnectAccountAction: (id: string) => { io.calls.push(id); return io.answer(id); },
}));

const { AccountRow } = await import('@/components/social/account-row');

const ACCOUNT = 'e0000000-0000-4000-8000-000000000009';
type RowProps = Parameters<typeof AccountRow>[0];
const element = (over: Partial<RowProps> = {}) => createElement(AccountRow, {
  id: ACCOUNT, platform: 'x', name: 'Rivera fair on X', status: 'connected', lastError: null, lastSyncedAt: null,
  canDisconnect: true, ...over,
});
const row = (over: Partial<RowProps> = {}) => render(h.hooks, element(over));
const disconnect = (tree: ReturnType<typeof row>): Node => byName(tree, 'Disconnect', 'button');
const icons = (node: Node) => nodes(node).map((n) => n.type).filter((type) => type === Loader2 || type === Unplug);

/** An action that stays in flight until the test settles it. */
function inFlight() {
  let finish!: (result: Result) => void;
  let fail!: (error: Error) => void;
  const promise = new Promise<Result>((resolve, reject) => { finish = resolve; fail = reject; });
  io.answer = () => promise;
  return { finish, fail };
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts = { success: [], error: [] };
  h.timeZone = 'America/New_York';
  io.pending = false;
  io.calls = [];
  io.asked = [];
  io.proceed = true;
  io.answer = async () => ({ ok: true });
});

describe('a connected social account row', () => {
  it('names the account and the platform it is on', () => {
    const tree = row();
    expect(has(tree, 'Rivera fair on X')).toBe(true);
    expect(nodes(tree).filter((n) => n.props['aria-label'] === 'X (Twitter)')).toHaveLength(1);
  });

  it('shows when the account last synced, on the family\'s clock', () => {
    // 03:30 UTC on the 5th is 23:30 on the 4th in New York (EDT).
    const shown = text(row({ lastSyncedAt: '2026-10-05T03:30:00.000Z' }));
    expect(shown).toContain('Sun, Oct 4, 11:30 PM');
    expect(shown).not.toContain('Oct 5');
  });

  it('shows why an account that has not synced is not ready', () => {
    const tree = row({ status: 'pending', lastError: 'Credentials present. Complete the OAuth authorization to finish connecting.' });
    expect(has(tree, 'Credentials present. Complete the OAuth authorization to finish connecting.')).toBe(true);
  });

  it('tells the family to reconnect X in words, not as a translation key', () => {
    // lib/social/account-tokens.ts stores the KEY when X's refresh token is spent.
    const tree = row({ lastError: 'socialX.reconnectRequired' });
    expect(has(tree, 'Reconnect this X account before publishing.')).toBe(true);
    expect(has(tree, 'socialX.reconnectRequired')).toBe(false);
  });

  it('keeps showing what went wrong on an account that has synced before', () => {
    const tree = row({ status: 'error', lastSyncedAt: '2026-10-05T03:30:00.000Z', lastError: 'The provider rejected the stored sign-in.' });
    expect(has(tree, 'The provider rejected the stored sign-in.')).toBe(true);
  });
});

describe('the Disconnect button on a social account row', () => {
  it('Disconnect disconnects this account, by its id, and reports nothing wrong', async () => {
    const button = disconnect(row());
    expect(button.props.type).toBe('button');
    expect(button.props.disabled).toBe(false);
    expect(icons(button)).toEqual([Unplug]);
    await click(button);
    expect(io.calls).toEqual([ACCOUNT]);
    expect(h.toasts.error).toEqual([]);
  });

  it('Disconnect asks first, naming the account and what is deleted', async () => {
    await click(disconnect(row({ name: 'Okafor bakery on X' })));
    expect(io.asked).toEqual([{
      title: 'Disconnect Okafor bakery on X?',
      body: 'Bubaly removes this account and deletes the sign-in it keeps for it. You can connect it again later.',
      confirmLabel: 'Disconnect',
    }]);
    expect(io.calls).toEqual([ACCOUNT]);
  });

  it('Disconnect leaves the account connected when the family says no', async () => {
    io.proceed = false;
    await click(disconnect(row()));
    expect(io.asked).toHaveLength(1);
    expect(io.calls).toEqual([]);
    expect(h.toasts.error).toEqual([]);
    const after = disconnect(row());
    expect(after.props.disabled).toBe(false);
    expect(icons(after)).toEqual([Unplug]);
  });

  it('Disconnect is disabled and spins while the account is being disconnected, then settles', async () => {
    const action = inFlight();
    const pressed = click(disconnect(row()));
    await settle();
    const busy = disconnect(row());
    expect(busy.props.disabled).toBe(true);
    expect(icons(busy)).toEqual([Loader2]);
    action.finish({ ok: true });
    await pressed;
    const after = disconnect(row());
    expect(after.props.disabled).toBe(false);
    expect(icons(after)).toEqual([Unplug]);
    expect(io.calls).toEqual([ACCOUNT]);
  });

  it('Disconnect says why when the account was not disconnected', async () => {
    io.answer = async () => ({ ok: false, error: 'Could not disconnect that account.' });
    await click(disconnect(row()));
    expect(io.calls).toEqual([ACCOUNT]);
    expect(h.toasts.error).toEqual(['Could not disconnect that account.']);
    expect(disconnect(row()).props.disabled).toBe(false);
  });

  it('Disconnect says something went wrong when the refusal carries no reason', async () => {
    io.answer = async () => ({ ok: false });
    await click(disconnect(row()));
    expect(h.toasts.error).toEqual(['Something went wrong']);
  });

  it('Disconnect shows the reason a refused member is given, and stops spinning', async () => {
    const action = inFlight();
    const pressed = click(disconnect(row()));
    await settle();
    expect(disconnect(row()).props.disabled).toBe(true);
    action.fail(new Error('You do not have permission to use this social account.'));
    await pressed;
    expect(h.toasts.error).toEqual(['You do not have permission to use this social account.']);
    const after = disconnect(row());
    expect(after.props.disabled).toBe(false);
    expect(icons(after)).toEqual([Unplug]);
  });

  it('Disconnect is not drawn for a member who may not disconnect accounts', () => {
    const tree = row({ canDisconnect: false });
    expect(allByName(tree, 'Disconnect')).toEqual([]);
    expect(nodes(tree).filter((n) => n.type === 'button')).toEqual([]);
    expect(has(tree, 'Rivera fair on X')).toBe(true);
  });
});
