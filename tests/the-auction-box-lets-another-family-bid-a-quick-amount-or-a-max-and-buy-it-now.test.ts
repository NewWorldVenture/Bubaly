// components/marketplace/auction-panel.tsx — the live auction box on another
// family's listing. A bidder can tap one of the quick-bid amounts, type a max
// (proxy) bid and press Bid, or, before any bid lands, Buy it now at the fixed
// price. Each control is driven here the way a user would, and the outcome is
// read from the server action's arguments, the toasts and the SCREEN after the
// panel's own re-read of the listing and its bids.
//
// The REAL AuctionPanel, rendered with tests/helpers/module-harness.tsx against
// an InMemorySupabase. Only module boundaries are replaced: the server actions,
// the router, the Supabase browser client (with a recording realtime channel),
// toast and the locale provider (the real en-US catalogue).
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { createInMemorySupabase, type InMemorySupabase } from './helpers/in-memory-supabase';
import { byName, change, click, has, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const actions = vi.hoisted(() => ({ placeBidAction: vi.fn(), buyNowAction: vi.fn() }));
const router = vi.hoisted(() => ({ refresh: vi.fn() }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
// The confirm dialog: answers what the test sets, and records what it was asked.
const asked = vi.hoisted(() => [] as { title: string; body?: string; confirmLabel?: string; destructive?: boolean }[]);
vi.mock('@/components/ui/confirm', () => ({
  useConfirm: () => async (request: (typeof asked)[number]) => { asked.push(request); return h.confirmAnswer; },
}));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/app/(app)/marketplace/auctions/actions', () => actions);
vi.mock('next/navigation', () => ({ useRouter: () => router }));
// The browser client: the in-memory database for reads, and a channel that
// records what the panel subscribes to.
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => {
    const db = h.db as InMemorySupabase;
    const channel = {
      on: (_kind: string, filter: Record<string, string>) => { subscriptions.push(filter); return channel; },
      subscribe: () => channel,
    };
    return { from: (table: string) => db.from(table), channel: () => channel, removeChannel: async () => 'ok' };
  },
}));
const subscriptions: Record<string, string>[] = [];

const { AuctionPanel } = await import('@/components/marketplace/auction-panel');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);

const ME = h.app.familyId;
const OAK = '0f0f0f0f-0000-4000-8000-0000000000aa';
const SELLER = '0f0f0f0f-0000-4000-8000-0000000000bb';
const ELM = '0f0f0f0f-0000-4000-8000-0000000000cc';
const LISTING = 'listing-canoe';
const NOW = new Date('2026-10-10T15:00:00Z');
const ENDS = '2026-10-12T15:00:00Z';

let db: InMemorySupabase;

type ListingSeed = { current: number; count: number; leader: string | null; buyNow: number | null };

function seed({ current, count, leader, buyNow }: ListingSeed) {
  db.seed('marketplace_listings', [{
    id: LISTING, family_id: SELLER, sale_format: 'auction', status: 'available',
    starting_bid_cents: 1000, current_bid_cents: current, bid_count: count,
    has_reserve: false, reserve_met: true, buy_now_cents: buyNow,
    auction_starts_at: '2026-10-08T15:00:00Z', auction_ends_at: ENDS,
    highest_bidder_family_id: leader,
  }]);
}

function bidRow(id: string, family: string, cents: number, status: string, at: string) {
  return { id, listing_id: LISTING, bidder_family_id: family, amount_cents: cents, status, created_at: at, is_auto: false };
}

/** The props the item page hands the panel, read from the seeded listing. */
function props({ current, count, leader, buyNow }: ListingSeed) {
  return {
    listingId: LISTING, isOwner: false, myFamilyId: ME,
    initial: {
      saleFormat: 'auction', status: 'available', startingBidCents: 1000, currentBidCents: current,
      bidCount: count, hasReserve: false, reserveMet: true, buyNowCents: buyNow,
      auctionStartsAt: '2026-10-08T15:00:00Z', auctionEndsAt: ENDS, highestBidderFamilyId: leader,
    },
    initialBids: db.table('marketplace_bids').map((row) => ({ ...row })) as never,
  };
}

// Oak Lane leads at $25.00 after two bids: the next bid is at least $26.00,
// and the ladder offers $26.00, $28.00 and $31.00.
const BIDDING: ListingSeed = { current: 2500, count: 2, leader: OAK, buyNow: null };
// Nobody has bid yet, so Buy it now ($50.00) is still open.
const UNBID: ListingSeed = { current: 0, count: 0, leader: null, buyNow: 5000 };

let current: ReturnType<typeof props>;
const screen = () => render(h.hooks, createElement(AuctionPanel, current));

function mount(fixture: ListingSeed) {
  seed(fixture);
  if (fixture.count > 0) {
    db.seed('marketplace_bids', [
      bidRow('b-oak', OAK, 2500, 'active', '2026-10-10T14:00:00Z'),
      bidRow('b-elm', ELM, 2400, 'outbid', '2026-10-10T13:00:00Z'),
    ]);
  }
  current = props(fixture);
  return screen();
}

/** What the place-bid RPC does when this family's max takes the lead. */
function weTakeTheLead(visibleCents: number) {
  const listing = db.table('marketplace_listings')[0];
  Object.assign(listing, { current_bid_cents: visibleCents, bid_count: Number(listing.bid_count) + 1, highest_bidder_family_id: ME });
  for (const row of db.table('marketplace_bids')) if (row.status === 'active') row.status = 'outbid';
  db.seed('marketplace_bids', [bidRow('b-me', ME, visibleCents, 'active', '2026-10-10T15:00:01Z')]);
}

const inputs = (tree: ReturnType<typeof screen>) => nodes(tree).filter((node) => node.type === 'input');
const maxBox = (tree: ReturnType<typeof screen>): Node => {
  const found = inputs(tree).filter((node) => node.props.placeholder === t('auctionPanel.maxBidMin', { amount: '$26.00' }));
  expect(found).toHaveLength(1);
  return found[0];
};
/** The bid history list, as the screen lists it. */
const history = (tree: ReturnType<typeof screen>) => nodes(tree).filter((node) => node.type === 'li').map((li) => words(li).replace(/\s+/g, ' ').trim());
/** An element's text with its elements spaced apart, as the row's gaps and margins lay them out. */
function words(node: unknown): string {
  if (Array.isArray(node)) return node.map(words).join(' ');
  if (node && typeof node === 'object' && 'props' in node) return words((node as Node).props.children);
  return typeof node === 'string' || typeof node === 'number' ? String(node) : '';
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
  vi.setSystemTime(NOW);
  resetHookSlots(h.hooks);
  db = createInMemorySupabase();
  h.db = db;
  h.toasts = { success: [], error: [] };
  h.confirmAnswer = true;
  h.timeZone = 'UTC';
  subscriptions.length = 0;
  asked.length = 0;
  actions.placeBidAction.mockReset();
  actions.buyNowAction.mockReset();
  router.refresh.mockReset();
});
afterEach(() => { vi.useRealTimers(); });

describe('the auction box on another family\'s listing', () => {
  it('shows the live auction to a bidder who does not lead, and listens for new bids on this listing', () => {
    const tree = mount(BIDDING);
    expect(has(tree, '$25.00')).toBe(true);
    expect(has(tree, '2d 0h')).toBe(true);
    expect(has(tree, t('auction.youreWinning'))).toBe(false);
    expect(history(tree)).toEqual(['A bidder $25.00', 'A bidder outbid $24.00']);
    expect(subscriptions).toContainEqual(expect.objectContaining({ table: 'marketplace_bids', filter: `listing_id=eq.${LISTING}` }));
  });

  it('CONTROL-EFD9C4F7275B a quick-bid amount places a max bid of exactly that amount and the screen shows this family leading', async () => {
    let tree = mount(BIDDING);
    const ladder = ['$26.00', '$28.00', '$31.00'].map((amount) => byName(tree, amount, 'button'));
    for (const button of ladder) expect(button.props.disabled).toBe(false);

    actions.placeBidAction.mockImplementation(async () => {
      weTakeTheLead(2600);
      return { ok: true, data: { leading: true, currentCents: 2600, extended: false } };
    });
    // The second rung, so the amount sent is that rung's and not the minimum.
    await click(ladder[1]);
    await settle();

    expect(actions.placeBidAction).toHaveBeenCalledTimes(1);
    expect(actions.placeBidAction).toHaveBeenCalledWith({ listingId: LISTING, maxCents: 2800 });
    expect(h.toasts.success).toEqual(['You’re the top bidder! 🎉']);
    expect(h.toasts.error).toEqual([]);
    expect(router.refresh).toHaveBeenCalledTimes(1);

    // The panel re-read the listing and its bids: the new price, the lead, and
    // this family's bid at the top of the history. A leading household is not
    // offered another bid.
    tree = screen();
    expect(has(tree, '$26.00')).toBe(true);
    expect(has(tree, t('auction.youreWinning'))).toBe(true);
    expect(has(tree, '3 bids')).toBe(true);
    expect(history(tree)[0]).toBe('You $26.00');
    expect(history(tree)).toContain('A bidder outbid $25.00');
    expect(inputs(tree)).toHaveLength(0);
    expect(() => byName(tree, '$28.00', 'button')).toThrow();
  });

  it('a quick-bid amount the server refuses shows the reason and leaves the auction as it was', async () => {
    let tree = mount(BIDDING);
    const reason = t('actions.minimumBidIs', { amount: '$27.00' });
    actions.placeBidAction.mockResolvedValue({ ok: false, error: reason });

    await click(byName(tree, '$26.00', 'button'));
    await settle();

    expect(actions.placeBidAction).toHaveBeenCalledWith({ listingId: LISTING, maxCents: 2600 });
    expect(h.toasts.error).toEqual([reason]);
    expect(h.toasts.success).toEqual([]);
    expect(router.refresh).not.toHaveBeenCalled();
    tree = screen();
    expect(has(tree, t('auction.youreWinning'))).toBe(false);
    expect(byName(tree, '$26.00', 'button').props.disabled).toBe(false);
  });

  it('CONTROL-B17FD935A0A6 the max bid box is a decimal number field that names the minimum and keeps what is typed', () => {
    let tree = mount(BIDDING);
    const box = maxBox(tree);
    expect(box.props.type).toBe('number');
    expect(box.props.inputMode).toBe('decimal');
    expect(box.props.min).toBe(26);
    expect(box.props.step).toBe('0.01');
    expect(box.props.value).toBe('');
    // The unit sits beside it, in the reader's notation.
    expect(nodes(tree).some((node) => node.type === 'span' && text(node) === '$' && String(node.props.className).includes('left-3'))).toBe(true);

    change(box, '47.25');
    tree = screen();
    expect(maxBox(tree).props.value).toBe('47.25');
    expect(byName(tree, 'Bid', 'button').props.disabled).toBe(false);

    change(maxBox(tree), '');
    tree = screen();
    expect(maxBox(tree).props.value).toBe('');
    expect(byName(tree, 'Bid', 'button').props.disabled).toBe(true);
  });

  it('CONTROL-1D726D0D216C Bid places the typed max in cents, clears the box and shows the new lead', async () => {
    let tree = mount(BIDDING);
    const button = byName(tree, 'Bid', 'button');
    // Nothing typed: nothing to bid.
    expect(button.props.disabled).toBe(true);
    expect(nodes(tree).filter((node) => node.type === 'form')).toHaveLength(0);

    change(maxBox(tree), '47.25');
    tree = screen();
    actions.placeBidAction.mockImplementation(async () => {
      weTakeTheLead(2600);
      return { ok: true, data: { leading: true, currentCents: 2600, extended: true } };
    });
    await click(byName(tree, 'Bid', 'button'));
    await settle();

    expect(actions.placeBidAction).toHaveBeenCalledTimes(1);
    expect(actions.placeBidAction).toHaveBeenCalledWith({ listingId: LISTING, maxCents: 4725 });
    expect(h.toasts.success).toEqual(['You’re the top bidder — clock extended!']);
    expect(router.refresh).toHaveBeenCalledTimes(1);

    tree = screen();
    expect(has(tree, t('auction.youreWinning'))).toBe(true);
    expect(history(tree)[0]).toBe('You $26.00');
    // The bid controls are gone for the leader, so the box was cleared, not left behind.
    expect(inputs(tree)).toHaveLength(0);
  });

  it('Bid that is outbid by a proxy says so, clears the box and still shows the other family leading', async () => {
    let tree = mount(BIDDING);
    change(maxBox(tree), '26.50');
    tree = screen();
    actions.placeBidAction.mockImplementation(async () => {
      // Oak Lane's hidden max answers: the price rises, Oak Lane still leads.
      const listing = db.table('marketplace_listings')[0];
      Object.assign(listing, { current_bid_cents: 2750, bid_count: 4 });
      db.seed('marketplace_bids', [bidRow('b-me', ME, 2650, 'outbid', '2026-10-10T15:00:01Z'), bidRow('b-oak2', OAK, 2750, 'active', '2026-10-10T15:00:02Z')]);
      return { ok: true, data: { leading: false, currentCents: 2750 } };
    });
    await click(byName(tree, 'Bid', 'button'));
    await settle();

    expect(actions.placeBidAction).toHaveBeenCalledWith({ listingId: LISTING, maxCents: 2650 });
    expect(h.toasts.success).toEqual(['Bid placed — but you were outbid by a proxy bid. Raise your max to lead.']);
    tree = screen();
    expect(has(tree, '$27.50')).toBe(true);
    expect(has(tree, t('auction.youreWinning'))).toBe(false);
    expect(history(tree)).toContain('You outbid $26.50');
    const box = inputs(tree);
    expect(box).toHaveLength(1);
    expect(box[0].props.value).toBe('');
    // The ladder follows the new price: $28.50 is the next minimum.
    expect(byName(tree, '$28.50', 'button').props.disabled).toBe(false);
  });

  it('Bid the server refuses shows the reason and keeps the typed max to correct', async () => {
    let tree = mount(BIDDING);
    change(maxBox(tree), '30');
    tree = screen();
    actions.placeBidAction.mockResolvedValue({ ok: false, error: t('actions.onlyAParentGuardianCan16') });
    await click(byName(tree, 'Bid', 'button'));
    await settle();

    expect(actions.placeBidAction).toHaveBeenCalledWith({ listingId: LISTING, maxCents: 3000 });
    expect(h.toasts.error).toEqual([t('actions.onlyAParentGuardianCan16')]);
    expect(router.refresh).not.toHaveBeenCalled();
    tree = screen();
    expect(maxBox(tree).props.value).toBe('30');
  });

  it('CONTROL-C64A43393399 Buy it now is offered before any bid, at the fixed price, and buys the listing', async () => {
    let tree = mount(UNBID);
    const buy = byName(tree, t('auctionPanel.buyItNowForAmount', { amount: '$50.00' }), 'button');
    expect(buy.props.disabled).toBe(false);

    actions.buyNowAction.mockImplementation(async () => {
      Object.assign(db.table('marketplace_listings')[0], { status: 'claimed' });
      return { ok: true, data: { orderId: 'order-1' } };
    });
    await click(buy);
    await settle();

    expect(actions.buyNowAction).toHaveBeenCalledTimes(1);
    expect(actions.buyNowAction).toHaveBeenCalledWith(LISTING);
    expect(actions.placeBidAction).not.toHaveBeenCalled();
    expect(h.toasts.success).toEqual([t('auctionPanel.boughtCheckYourOrdersTo')]);
    expect(router.refresh).toHaveBeenCalledTimes(1);
    tree = screen();
    expect(has(tree, '$10.00')).toBe(true);
  });

  it('Buy it now asks first, naming the price, and Cancel buys nothing', async () => {
    let tree = mount(UNBID);
    h.confirmAnswer = false;
    await click(byName(tree, t('auctionPanel.buyItNowForAmount', { amount: '$50.00' }), 'button'));
    await settle();

    expect(asked).toHaveLength(1);
    expect(asked[0].title).toBe(t('auctionPanel.buyNowQ', { amount: '$50.00' }));
    expect(asked[0].title).toBe('Buy it now for $50.00?');
    expect(asked[0].body).toBe(t('auctionPanel.buyNowBody'));
    expect(asked[0].confirmLabel).toBe('Buy it now');
    expect(actions.buyNowAction).not.toHaveBeenCalled();
    expect(h.toasts.success).toEqual([]);
    tree = screen();
    expect(byName(tree, t('auctionPanel.buyItNowForAmount', { amount: '$50.00' }), 'button').props.disabled).toBe(false);

    // Saying yes the second time buys it.
    h.confirmAnswer = true;
    actions.buyNowAction.mockResolvedValue({ ok: true, data: { orderId: 'order-1' } });
    await click(byName(tree, t('auctionPanel.buyItNowForAmount', { amount: '$50.00' }), 'button'));
    await settle();
    expect(asked).toHaveLength(2);
    expect(actions.buyNowAction).toHaveBeenCalledWith(LISTING);
  });

  it('after Buy it now the panel stops offering the auction it just ended', async () => {
    let tree = mount(UNBID);
    actions.buyNowAction.mockImplementation(async () => {
      Object.assign(db.table('marketplace_listings')[0], { status: 'claimed' });
      return { ok: true, data: { orderId: 'order-1' } };
    });
    await click(byName(tree, t('auctionPanel.buyItNowForAmount', { amount: '$50.00' }), 'button'));
    await settle();
    expect(h.toasts.success).toEqual([t('auctionPanel.boughtCheckYourOrdersTo')]);

    tree = screen();
    expect(has(tree, t('auctionPanel.buyItNowForAmount', { amount: '$50.00' }))).toBe(false);
    expect(nodes(tree).filter((node) => node.type === 'button')).toHaveLength(0);
    expect(inputs(tree)).toHaveLength(0);
  });

  it('Buy it now the server refuses shows the reason', async () => {
    const tree = mount(UNBID);
    actions.buyNowAction.mockResolvedValue({ ok: false, error: t('actions.buyItNowIsnT') });
    await click(byName(tree, t('auctionPanel.buyItNowForAmount', { amount: '$50.00' }), 'button'));
    await settle();

    expect(actions.buyNowAction).toHaveBeenCalledWith(LISTING);
    expect(h.toasts.error).toEqual([t('actions.buyItNowIsnT')]);
    expect(h.toasts.success).toEqual([]);
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it('Buy it now closes at the first bid', () => {
    seed({ ...BIDDING, buyNow: 5000 });
    current = props({ ...BIDDING, buyNow: 5000 });
    const tree = screen();
    expect(has(tree, t('auctionPanel.buyItNowForAmount', { amount: '$50.00' }))).toBe(false);
    expect(byName(tree, '$26.00', 'button').props.disabled).toBe(false);
  });

  it('the seller\'s own family is offered no bid and no Buy it now', () => {
    seed(UNBID);
    current = { ...props(UNBID), isOwner: true, myFamilyId: SELLER };
    const tree = screen();
    expect(nodes(tree).filter((node) => node.type === 'button')).toHaveLength(0);
    expect(inputs(tree)).toHaveLength(0);
    expect(has(tree, t('auction.thisIsYourFamilysAuctionSit'))).toBe(true);
  });
});
