// components/marketplace/offer-inbox.tsx — the owner's inbox on a listing's
// detail page (app/(app)/marketplace/item/[id]/page.tsx mounts it for the
// owner when the listing has open offers). Each offer row has two controls:
// Accept (the atomic, ownership-checked `marketplace_accept_offer` RPC that
// hands the item off and declines every other open offer) and a bare X that
// declines that one offer (`marketplace_decline_offer`).
//
// The real OfferInbox, rendered with tests/helpers/module-harness.tsx. Only
// the network (the Supabase client), the router and the toast are mocked.
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { allByName, byName, click, has, nodes, render, settle, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const net = vi.hoisted(() => ({
  rpc: null as unknown as Mock,
  refresh: null as unknown as Mock,
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/ui/confirm', async () => (await import('./helpers/module-harness')).confirmModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({ rpc: (...args: unknown[]) => net.rpc(...args) }) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => net.refresh() }) }));

const { OfferInbox } = await import('@/components/marketplace/offer-inbox');

const OFFERS = [
  { id: 'offer-ada', name: 'Ada', kindLabel: 'Offer', amount: '$40.00', message: 'Can pick up Saturday' },
  { id: 'offer-bea', name: 'Bea', kindLabel: 'Interested', amount: '', message: '' },
];

const PERMISSION = "You don't have permission to do that. Ask a family admin if you think this is a mistake.";

const page = () => render(h.hooks, createElement(OfferInbox, { offers: OFFERS }));

/** The <li> of one offer, found by the offerer's name. */
function row(tree: ReturnType<typeof page>, name: string): Node {
  const found = nodes(tree).filter((node) => node.type === 'li' && has(node, name));
  expect(found).toHaveLength(1);
  return found[0];
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts.success = [];
  h.toasts.error = [];
  h.confirmAnswer = true;
  net.rpc = vi.fn(async () => ({ data: 'order-1', error: null }));
  net.refresh = vi.fn();
});

describe('the offer inbox', () => {
  it('lists every open offer with its name, kind, amount and message', () => {
    const tree = page();
    expect(has(tree, 'Offers on your listing')).toBe(true);
    expect(has(row(tree, 'Ada'), '· Offer · $40.00')).toBe(true);
    expect(has(row(tree, 'Ada'), 'Can pick up Saturday')).toBe(true);
    expect(has(row(tree, 'Bea'), '· Interested')).toBe(true);
    expect(has(row(tree, 'Bea'), '$')).toBe(false);
  });

  it('CONTROL-16C146860E01 the Accept button hands the item off to that offer through the accept RPC', async () => {
    let tree = page();
    // Two rows, two Accept buttons: the one in Bea's row is Bea's.
    expect(allByName(tree, 'Accept', 'button')).toHaveLength(2);
    const accept = byName(row(tree, 'Bea'), 'Accept', 'button');
    expect(accept.props.type).toBe('button');
    expect(accept.props.disabled).toBe(false);

    await click(accept);
    expect(net.rpc).toHaveBeenCalledTimes(1);
    expect(net.rpc).toHaveBeenCalledWith('marketplace_accept_offer', { p_offer: 'offer-bea' });
    expect(net.refresh).toHaveBeenCalledTimes(1);
    expect(h.toasts.success).toHaveLength(1);
    expect(h.toasts.error).toEqual([]);

    tree = page();
    // The accepted offer is gone from the screen.
    expect(nodes(tree).filter((node) => node.type === 'li' && has(node, 'Bea'))).toHaveLength(0);
  });

  it('CONTROL-16C146860E01 the Accept button is disabled and busy while its request runs, and a second tap sends nothing', async () => {
    let release: (value: unknown) => void = () => {};
    net.rpc = vi.fn(() => new Promise((resolve) => { release = resolve; }));
    let tree = page();
    const running = (byName(row(tree, 'Ada'), 'Accept', 'button').props.onClick as () => Promise<void>)();
    await settle();

    tree = page();
    const accept = byName(row(tree, 'Ada'), 'Accept', 'button');
    expect(accept.props.disabled).toBe(true);
    expect(accept.props['aria-busy']).toBe(true);
    // The row's decline is held too, and the other row's Accept is not busy.
    expect(byName(row(tree, 'Ada'), "Decline Ada's offer", 'button').props.disabled).toBe(true);
    expect(byName(row(tree, 'Bea'), 'Accept', 'button').props['aria-busy']).toBe(false);
    // A tap on another row while one request runs sends nothing.
    await (byName(row(tree, 'Bea'), 'Accept', 'button').props.onClick as () => Promise<void>)();
    expect(net.rpc).toHaveBeenCalledTimes(1);

    release({ data: 'order-1', error: null });
    await running;
    await settle();
    tree = page();
    expect(byName(row(tree, 'Bea'), 'Accept', 'button').props.disabled).toBe(false);
  });

  it('CONTROL-16C146860E01 a refused Accept says why and leaves the offer on screen', async () => {
    net.rpc = vi.fn(async () => ({ data: null, error: { code: '42501', message: 'Only the listing owner can accept offers' } }));
    let tree = page();
    await click(byName(row(tree, 'Ada'), 'Accept', 'button'));
    expect(net.rpc).toHaveBeenCalledWith('marketplace_accept_offer', { p_offer: 'offer-ada' });
    expect(h.toasts.error).toEqual([PERMISSION]);
    expect(h.toasts.success).toEqual([]);
    expect(net.refresh).not.toHaveBeenCalled();

    tree = page();
    const accept = byName(row(tree, 'Ada'), 'Accept', 'button');
    expect(accept.props.disabled).toBe(false);
    expect(accept.props['aria-busy']).toBe(false);
  });

  it('CONTROL-65175BA20541 the X button is named for the offerer and declines only that offer', async () => {
    let tree = page();
    const decline = byName(tree, "Decline Bea's offer", 'button');
    expect(decline).toBe(byName(row(tree, 'Bea'), "Decline Bea's offer", 'button'));
    expect(decline.props.type).toBe('button');
    expect(decline.props.disabled).toBe(false);

    await click(decline);
    expect(net.rpc).toHaveBeenCalledTimes(1);
    expect(net.rpc).toHaveBeenCalledWith('marketplace_decline_offer', { p_offer: 'offer-bea' });
    expect(net.refresh).toHaveBeenCalledTimes(1);
    expect(h.toasts.success).toHaveLength(1);

    tree = page();
    // Bea's offer is gone; Ada's is still there to act on.
    expect(nodes(tree).filter((node) => node.type === 'li' && has(node, 'Bea'))).toHaveLength(0);
    expect(byName(row(tree, 'Ada'), 'Accept', 'button').props.disabled).toBe(false);
    expect(byName(tree, "Decline Ada's offer", 'button').props.disabled).toBe(false);
  });

  it('CONTROL-65175BA20541 a refused decline says why and keeps the offer', async () => {
    net.rpc = vi.fn(async () => ({ data: null, error: { code: '42501', message: 'Only the listing owner can decline offers' } }));
    let tree = page();
    await click(byName(tree, "Decline Ada's offer", 'button'));
    expect(net.rpc).toHaveBeenCalledWith('marketplace_decline_offer', { p_offer: 'offer-ada' });
    expect(h.toasts.error).toEqual([PERMISSION]);
    expect(net.refresh).not.toHaveBeenCalled();
    tree = page();
    expect(byName(tree, "Decline Ada's offer", 'button').props.disabled).toBe(false);
  });

  it('shows nothing once the last offer is declined', async () => {
    const tree = render(h.hooks, createElement(OfferInbox, { offers: [OFFERS[0]] }));
    await click(byName(tree, "Decline Ada's offer", 'button'));
    expect(render(h.hooks, createElement(OfferInbox, { offers: [OFFERS[0]] }))).toBeNull();
  });
});
