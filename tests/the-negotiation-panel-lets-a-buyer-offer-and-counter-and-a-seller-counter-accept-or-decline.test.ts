// components/marketplace/negotiation-panel.tsx — the "Make an Offer" box on a
// listing's page (app/(app)/marketplace/item/[id]/page.tsx). A buyer with no
// open thread gets "Make an Offer", which opens an amount box, a note and Send.
// A buyer with an open thread, and the seller on each thread, see the rounds
// and the moves that side may make: accept the current amount, counter (an
// amount box with Send and Cancel), decline (seller) or withdraw (buyer).
//
// The REAL NegotiationPanel (with its OfferOpener and ThreadView), rendered
// with tests/helpers/module-harness.tsx. Only module boundaries are replaced:
// the two server actions, the router, the toast, the Supabase browser client
// and the locale provider (the real en-US catalogue). After a successful move
// the component calls router.refresh(); the page re-renders it with the new
// threads, which these tests do by rendering again with those props.
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { createFormat } from '@/lib/utils/format';
import { suggestedCounterCents, suggestedOpeningCents } from '@/lib/marketplace/negotiation';
import { allByName, byName, change, click, has, nodes, render, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const spies = vi.hoisted(() => ({
  offer: vi.fn(),
  respond: vi.fn(),
  refresh: vi.fn(),
  // The real router is the same object on every render; the panel's realtime
  // effect is keyed on it.
  router: null as unknown,
  asked: [] as { title: string; body?: string; confirmLabel?: string; cancelLabel?: string }[],
}));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/ui/confirm', () => ({
  useConfirm: () => async (request: (typeof spies.asked)[number]) => { spies.asked.push(request); return h.confirmAnswer; },
}));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('next/navigation', () => {
  spies.router = { refresh: spies.refresh, push: () => {}, replace: () => {} };
  return { useRouter: () => spies.router };
});
vi.mock('@/app/(app)/marketplace/negotiations/actions', () => ({
  makeOfferAction: spies.offer,
  respondToOfferAction: spies.respond,
}));

const { NegotiationPanel } = await import('@/components/marketplace/negotiation-panel');
type Props = Parameters<typeof NegotiationPanel>[0];
type Thread = Props['threads'][number];

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const money = (cents: number) => createFormat('en-US').fmtMoney(cents, 'USD');

const ASK = 10000;           // $100.00
const LISTING = 'listing-7';

// The buyer's open thread: they offered $80, the seller countered $90 — the
// buyer's move.
const BUYER_THREAD: Thread = {
  id: 'neg-buyer', buyerName: 'Ana', status: 'open', currentAmountCents: 9000, lastActor: 'seller', agreedAmountCents: null,
  rounds: [
    { id: 'r1', actorRole: 'buyer', kind: 'offer', amountCents: 8000, message: 'Cash on pickup', createdAt: '2026-10-01T10:00:00Z' },
    { id: 'r2', actorRole: 'seller', kind: 'counter', amountCents: 9000, message: 'Meet me halfway', createdAt: '2026-10-01T12:00:00Z' },
  ],
};
// The seller's two threads: Ben offered $70 (the seller's move); Cleo was
// countered at $95 and the seller waits on her.
const BEN: Thread = {
  id: 'neg-ben', buyerName: 'Ben', status: 'open', currentAmountCents: 7000, lastActor: 'buyer', agreedAmountCents: null,
  rounds: [{ id: 'b1', actorRole: 'buyer', kind: 'offer', amountCents: 7000, message: null, createdAt: '2026-10-02T09:00:00Z' }],
};
const CLEO: Thread = {
  id: 'neg-cleo', buyerName: 'Cleo', status: 'open', currentAmountCents: 9500, lastActor: 'seller', agreedAmountCents: null,
  rounds: [
    { id: 'c1', actorRole: 'buyer', kind: 'offer', amountCents: 8500, message: null, createdAt: '2026-10-02T08:00:00Z' },
    { id: 'c2', actorRole: 'seller', kind: 'counter', amountCents: 9500, message: null, createdAt: '2026-10-02T08:30:00Z' },
  ],
};

let props: Props;
const view = (overrides: Partial<Props> = {}) => {
  props = { ...props, ...overrides };
  return render(h.hooks, createElement(NegotiationPanel, props));
};
const asBuyer = (threads: Thread[] = []) => view({ isOwner: false, canOffer: true, threads });
const asSeller = (threads: Thread[]) => view({ isOwner: true, canOffer: false, threads });

const inputLabelled = (tree: ReturnType<typeof view>, labelKey: string): Node => {
  const found = nodes(tree).filter((n) => n.type === 'input' && n.props['aria-label'] === t(labelKey));
  expect(found).toHaveLength(1);
  return found[0];
};
const noteInput = (tree: ReturnType<typeof view>): Node => {
  const found = nodes(tree).filter((n) => n.type === 'input' && n.props.placeholder === t('negotiation.addANoteOptional'));
  expect(found).toHaveLength(1);
  return found[0];
};
/** The bordered card that holds one buyer's thread on the seller's side. */
const card = (tree: ReturnType<typeof view>, buyerName: string): Node => {
  const found = nodes(tree).filter((n) => n.type === 'div' && n.key === `neg-${buyerName.toLowerCase()}`);
  expect(found).toHaveLength(1);
  return found[0];
};

beforeEach(() => {
  resetHookSlots(h.hooks);
  h.toasts.success = [];
  h.toasts.error = [];
  h.confirmAnswer = true;
  spies.asked.length = 0;
  for (const spy of [spies.offer, spies.respond, spies.refresh]) spy.mockReset();
  spies.offer.mockResolvedValue({ ok: true, data: { negotiationId: 'neg-new', countered: false } });
  spies.respond.mockResolvedValue({ ok: true, data: { status: 'open' } });
  props = { listingId: LISTING, askCents: ASK, isOwner: false, canOffer: true, threads: [] };
});

describe('a buyer with no open offer', () => {
  it('CONTROL-9190BDF107F4 CONTROL-C6D755C15CF7 the Make an Offer button opens the offer box with a suggested amount, the note and the asking-price hint', async () => {
    let tree = asBuyer();
    expect(has(tree, t('negotiationPanel.askingAmount', { amount: money(ASK) }))).toBe(true);
    expect(nodes(tree).some((n) => n.type === 'input')).toBe(false);
    await click(byName(tree, t('negotiation.makeAnOffer'), 'button'));
    tree = asBuyer();
    const amount = inputLabelled(tree, 'fieldName.offerAmount');
    expect(amount.props.type).toBe('number');
    expect(amount.props.inputMode).toBe('decimal');
    expect(amount.props.value).toBe(String(suggestedOpeningCents(ASK) / 100));
    expect(noteInput(tree).props.value).toBe('');
    expect(byName(tree, t('negotiation.send'), 'button')).toBeTruthy();
    expect(has(tree, t('negotiationPanel.offersBelowTheAsking', { amount: money(ASK) }))).toBe(true);
    expect(allByName(tree, t('negotiation.makeAnOffer'), 'button')).toHaveLength(0);
    expect(spies.offer).not.toHaveBeenCalled();
  });

  it('CONTROL-130E0DC68E49 CONTROL-D284CFA39A40 CONTROL-1A5B83A0F8D7 Send makes the typed offer with the typed note, toasts, refreshes, and the refreshed page shows the thread', async () => {
    await click(byName(asBuyer(), t('negotiation.makeAnOffer'), 'button'));
    let tree = asBuyer();
    change(inputLabelled(tree, 'fieldName.offerAmount'), '72.35');
    change(noteInput(tree), 'Can collect Saturday');
    tree = asBuyer();
    expect(inputLabelled(tree, 'fieldName.offerAmount').props.value).toBe('72.35');
    expect(noteInput(tree).props.value).toBe('Can collect Saturday');
    await click(byName(tree, t('negotiation.send'), 'button'));

    expect(spies.offer).toHaveBeenCalledTimes(1);
    expect(spies.offer).toHaveBeenCalledWith({ listingId: LISTING, amountCents: 7235, message: 'Can collect Saturday' });
    expect(h.toasts.success).toHaveLength(1);
    expect(h.toasts.error).toEqual([]);
    expect(spies.refresh).toHaveBeenCalledTimes(1);

    // The refreshed page hands down the new thread: the opener is gone and the
    // round is on screen, waiting on the seller.
    tree = asBuyer([{
      id: 'neg-new', buyerName: 'Ana', status: 'open', currentAmountCents: 7235, lastActor: 'buyer', agreedAmountCents: null,
      rounds: [{ id: 'n1', actorRole: 'buyer', kind: 'offer', amountCents: 7235, message: 'Can collect Saturday', createdAt: '2026-10-03T10:00:00Z' }],
    }]);
    expect(allByName(tree, t('negotiation.makeAnOffer'), 'button')).toHaveLength(0);
    expect(nodes(tree).filter((n) => n.type === 'input')).toHaveLength(0);
    expect(has(tree, t('negotiation.buyerOfferedAmount', { amount: money(7235) }))).toBe(true);
    expect(has(tree, 'Can collect Saturday')).toBe(true);
    expect(has(tree, t('negotiation.waitingOnTheOtherSide'))).toBe(true);
    expect(byName(tree, t('negotiation.withdraw'), 'button')).toBeTruthy();
  });

  it('CONTROL-1A5B83A0F8D7 Send refuses an offer at or above the asking price without calling the server', async () => {
    await click(byName(asBuyer(), t('negotiation.makeAnOffer'), 'button'));
    change(inputLabelled(asBuyer(), 'fieldName.offerAmount'), '100');
    await click(byName(asBuyer(), t('negotiation.send'), 'button'));
    expect(spies.offer).not.toHaveBeenCalled();
    expect(h.toasts.error).toEqual([t('negotiation.atOrAboveTheAskingPrice', { ask: money(ASK) })]);
    expect(inputLabelled(asBuyer(), 'fieldName.offerAmount').props.value).toBe('100');
  });

  it('CONTROL-1A5B83A0F8D7 a refused offer shows the server’s error and keeps the box open with what was typed', async () => {
    spies.offer.mockResolvedValue({ ok: false, error: 'This listing doesn’t take offers.' });
    await click(byName(asBuyer(), t('negotiation.makeAnOffer'), 'button'));
    change(inputLabelled(asBuyer(), 'fieldName.offerAmount'), '64');
    change(noteInput(asBuyer()), 'Still available?');
    await click(byName(asBuyer(), t('negotiation.send'), 'button'));
    expect(spies.offer).toHaveBeenCalledWith({ listingId: LISTING, amountCents: 6400, message: 'Still available?' });
    expect(h.toasts.error).toEqual(['This listing doesn’t take offers.']);
    expect(h.toasts.success).toEqual([]);
    expect(spies.refresh).not.toHaveBeenCalled();
    const tree = asBuyer();
    expect(inputLabelled(tree, 'fieldName.offerAmount').props.value).toBe('64');
    expect(noteInput(tree).props.value).toBe('Still available?');
  });

  it('offers no opener on a listing the buyer cannot offer on', () => {
    const tree = view({ isOwner: false, canOffer: false, threads: [] });
    expect(allByName(tree, t('negotiation.makeAnOffer'), 'button')).toHaveLength(0);
  });
});

describe('a buyer whose offer the seller countered', () => {
  it('CONTROL-8FFE8A1440D5 the buyer’s thread shows each round with its note and the buyer’s moves, and no opener', () => {
    const tree = asBuyer([BUYER_THREAD]);
    expect(has(tree, t('negotiation.buyerOfferedAmount', { amount: money(8000) }))).toBe(true);
    expect(has(tree, 'Cash on pickup')).toBe(true);
    expect(has(tree, t('negotiation.sellerCounteredAmount', { amount: money(9000) }))).toBe(true);
    expect(has(tree, 'Meet me halfway')).toBe(true);
    expect(allByName(tree, t('negotiation.makeAnOffer'), 'button')).toHaveLength(0);
    expect(byName(tree, t('negotiationPanel.acceptAmount', { amount: money(9000) }), 'button')).toBeTruthy();
    expect(byName(tree, t('negotiation.counter'), 'button')).toBeTruthy();
    expect(byName(tree, t('negotiation.withdraw'), 'button')).toBeTruthy();
    expect(allByName(tree, t('negotiation.decline'), 'button')).toHaveLength(0);
    expect(has(tree, t('negotiation.waitingOnTheOtherSide'))).toBe(false);
  });

  it('CONTROL-AD20D1A30BD3 Accept agrees at the current amount, says so, refreshes, and the refreshed page shows the deal', async () => {
    spies.respond.mockResolvedValue({ ok: true, data: { status: 'agreed', orderId: 'order-9' } });
    await click(byName(asBuyer([BUYER_THREAD]), t('negotiationPanel.acceptAmount', { amount: money(9000) }), 'button'));
    expect(spies.respond).toHaveBeenCalledTimes(1);
    expect(spies.respond).toHaveBeenCalledWith({ negotiationId: 'neg-buyer', action: 'accept', amountCents: undefined, listingId: undefined });
    expect(spies.offer).not.toHaveBeenCalled();
    expect(h.toasts.success).toEqual([t('negotiationPanel.dealAgreedCheckYourOrders', { amount: money(9000) })]);
    expect(spies.refresh).toHaveBeenCalledTimes(1);

    const tree = asBuyer([{ ...BUYER_THREAD, status: 'agreed', agreedAmountCents: 9000, lastActor: 'buyer' }]);
    expect(has(tree, t('negotiationPanel.agreedAtAmount', { amount: money(9000) }))).toBe(true);
    expect(has(tree, `10${t('negotiation.offAsking')}`)).toBe(true);
    expect(allByName(tree, t('negotiation.counter'), 'button')).toHaveLength(0);
  });

  it('CONTROL-AD20D1A30BD3 a refused accept shows the server’s error and leaves the moves on screen', async () => {
    spies.respond.mockResolvedValue({ ok: false, error: 'This negotiation has already closed.' });
    await click(byName(asBuyer([BUYER_THREAD]), t('negotiationPanel.acceptAmount', { amount: money(9000) }), 'button'));
    expect(h.toasts.error).toEqual(['This negotiation has already closed.']);
    expect(h.toasts.success).toEqual([]);
    expect(spies.refresh).not.toHaveBeenCalled();
    expect(byName(asBuyer([BUYER_THREAD]), t('negotiation.counter'), 'button')).toBeTruthy();
  });

  it('CONTROL-B20686BCECCA CONTROL-5272E86F5E4F CONTROL-01A672CE372B the buyer’s Counter opens a suggested amount, and Send counters the typed amount through the offer action', async () => {
    let tree = asBuyer([BUYER_THREAD]);
    expect(nodes(tree).some((n) => n.type === 'input')).toBe(false);
    await click(byName(tree, t('negotiation.counter'), 'button'));
    tree = asBuyer([BUYER_THREAD]);
    const amount = inputLabelled(tree, 'fieldName.counterofferAmount');
    expect(amount.props.type).toBe('number');
    expect(amount.props.value).toBe(String(suggestedCounterCents(9000, ASK) / 100));
    expect(allByName(tree, t('negotiation.withdraw'), 'button')).toHaveLength(0);
    change(amount, '86.40');
    tree = asBuyer([BUYER_THREAD]);
    expect(inputLabelled(tree, 'fieldName.counterofferAmount').props.value).toBe('86.40');
    await click(byName(tree, t('negotiation.send'), 'button'));

    expect(spies.offer).toHaveBeenCalledTimes(1);
    expect(spies.offer).toHaveBeenCalledWith({ listingId: LISTING, amountCents: 8640 });
    expect(spies.respond).not.toHaveBeenCalled();
    expect(h.toasts.success).toEqual([t('negotiationPanel.counterSent')]);
    expect(spies.refresh).toHaveBeenCalledTimes(1);

    // The box closes, and the refreshed thread shows the counter, waiting on the seller.
    tree = asBuyer([{
      ...BUYER_THREAD, currentAmountCents: 8640, lastActor: 'buyer',
      rounds: [...BUYER_THREAD.rounds, { id: 'r3', actorRole: 'buyer', kind: 'counter', amountCents: 8640, message: null, createdAt: '2026-10-01T13:00:00Z' }],
    }]);
    expect(nodes(tree).some((n) => n.type === 'input')).toBe(false);
    expect(has(tree, t('negotiation.buyerCounteredAmount', { amount: money(8640) }))).toBe(true);
    expect(has(tree, t('negotiation.waitingOnTheOtherSide'))).toBe(true);
  });

  it('CONTROL-01A672CE372B the buyer’s counter Send refuses an amount at the asking price without calling the server', async () => {
    await click(byName(asBuyer([BUYER_THREAD]), t('negotiation.counter'), 'button'));
    change(inputLabelled(asBuyer([BUYER_THREAD]), 'fieldName.counterofferAmount'), '120');
    await click(byName(asBuyer([BUYER_THREAD]), t('negotiation.send'), 'button'));
    expect(spies.offer).not.toHaveBeenCalled();
    expect(spies.respond).not.toHaveBeenCalled();
    expect(h.toasts.error).toEqual([t('negotiation.atOrAboveTheAskingPrice', { ask: money(ASK) })]);
    expect(inputLabelled(asBuyer([BUYER_THREAD]), 'fieldName.counterofferAmount').props.value).toBe('120');
  });

  it('CONTROL-52CD1EE30E60 the counter box’s Cancel closes it and brings the moves back without sending anything', async () => {
    await click(byName(asBuyer([BUYER_THREAD]), t('negotiation.counter'), 'button'));
    let tree = asBuyer([BUYER_THREAD]);
    expect(inputLabelled(tree, 'fieldName.counterofferAmount')).toBeTruthy();
    await click(byName(tree, t('negotiation.cancel'), 'button'));
    tree = asBuyer([BUYER_THREAD]);
    expect(nodes(tree).some((n) => n.type === 'input')).toBe(false);
    expect(byName(tree, t('negotiation.counter'), 'button')).toBeTruthy();
    expect(byName(tree, t('negotiation.withdraw'), 'button')).toBeTruthy();
    expect(spies.offer).not.toHaveBeenCalled();
    expect(spies.respond).not.toHaveBeenCalled();
  });

  it('CONTROL-23C9AF29D2D4 Withdraw withdraws the buyer’s offer, says so and refreshes', async () => {
    await click(byName(asBuyer([BUYER_THREAD]), t('negotiation.withdraw'), 'button'));
    expect(spies.asked).toEqual([{
      title: t('negotiationPanel.withdrawOfferQ'),
      body: t('confirm.cannotBeUndone'),
      confirmLabel: t('negotiation.withdraw'),
    }]);
    expect(spies.respond).toHaveBeenCalledTimes(1);
    expect(spies.respond).toHaveBeenCalledWith({ negotiationId: 'neg-buyer', action: 'withdraw', amountCents: undefined, listingId: undefined });
    expect(h.toasts.success).toEqual([t('negotiationPanel.offerWithdrawn')]);
    expect(spies.refresh).toHaveBeenCalledTimes(1);
    // The page shows a buyer only their OPEN thread, so the refreshed panel
    // offers a fresh opener.
    expect(byName(asBuyer([]), t('negotiation.makeAnOffer'), 'button')).toBeTruthy();
  });

  it('CONTROL-23C9AF29D2D4 Withdraw asks first, and a cancelled ask withdraws nothing and keeps the thread', async () => {
    h.confirmAnswer = false;
    await click(byName(asBuyer([BUYER_THREAD]), t('negotiation.withdraw'), 'button'));
    expect(spies.asked).toHaveLength(1);
    expect(spies.respond).not.toHaveBeenCalled();
    expect(h.toasts.success).toEqual([]);
    expect(spies.refresh).not.toHaveBeenCalled();
    expect(byName(asBuyer([BUYER_THREAD]), t('negotiation.withdraw'), 'button')).toBeTruthy();
  });

  it('labels Withdraw as taking an offer back, not taking money out, in every language', () => {
    // de/it/nl/pt used to read "Abheben" / "Preleva" / "Opnemen" / "Levantar":
    // withdrawing cash from an account.
    const label = (code: string) => (JSON.parse(readFileSync(`lib/i18n/messages/${code}.json`, 'utf8')) as Record<string, string>)['negotiation.withdraw'];
    expect(label('de-DE')).toBe('Zurückziehen');
    expect(label('it-IT')).toBe('Ritira');
    expect(label('nl-NL')).toBe('Intrekken');
    expect(label('pt-PT')).toBe('Retirar');
    expect(label('es-ES')).toBe('Retirar');
    expect(label('fr-FR')).toBe('Retirer');
  });
});

describe('the seller', () => {
  it('says there are no offers yet when no buyer has made one', () => {
    const tree = asSeller([]);
    expect(has(tree, t('negotiation.noOffersYetWhenABuyer'))).toBe(true);
    expect(allByName(tree, t('negotiation.makeAnOffer'), 'button')).toHaveLength(0);
  });

  it('CONTROL-E646272FF758 each buyer’s thread is its own card with the buyer’s name, status line and the seller’s moves', () => {
    const tree = asSeller([BEN, CLEO]);
    const ben = card(tree, 'Ben');
    expect(has(ben, 'Ben')).toBe(true);
    expect(has(ben, t('negotiation.yourMoveTheyreAt', { amount: money(7000) }))).toBe(true);
    expect(has(ben, t('negotiation.buyerOfferedAmount', { amount: money(7000) }))).toBe(true);
    expect(allByName(ben, t('negotiationPanel.acceptAmount', { amount: money(7000) }), 'button')).toHaveLength(1);
    expect(allByName(ben, t('negotiation.counter'), 'button')).toHaveLength(1);
    expect(allByName(ben, t('negotiation.decline'), 'button')).toHaveLength(1);
    expect(allByName(ben, t('negotiation.withdraw'), 'button')).toHaveLength(0);

    const cleo = card(tree, 'Cleo');
    expect(has(cleo, t('negotiation.waitingOnTheBuyerYoureAt', { amount: money(9500) }))).toBe(true);
    expect(has(cleo, t('negotiation.waitingOnTheOtherSide'))).toBe(true);
    expect(allByName(cleo, t('negotiation.counter'), 'button')).toHaveLength(0);
    expect(allByName(cleo, t('negotiation.decline'), 'button')).toHaveLength(1);
  });

  it('CONTROL-AD20D1A30BD3 the seller’s Accept accepts that buyer’s thread', async () => {
    spies.respond.mockResolvedValue({ ok: true, data: { status: 'agreed', orderId: 'order-3' } });
    const tree = asSeller([BEN, CLEO]);
    await click(byName(card(tree, 'Ben'), t('negotiationPanel.acceptAmount', { amount: money(7000) }), 'button'));
    expect(spies.respond).toHaveBeenCalledWith({ negotiationId: 'neg-ben', action: 'accept', amountCents: undefined, listingId: undefined });
    expect(h.toasts.success).toEqual([t('negotiationPanel.dealAgreedCheckYourOrders', { amount: money(7000) })]);
    expect(spies.refresh).toHaveBeenCalledTimes(1);
    const after = asSeller([{ ...BEN, status: 'agreed', agreedAmountCents: 7000, lastActor: 'seller' }, CLEO]);
    expect(has(card(after, 'Ben'), t('negotiation.dealAgreedAt', { amount: money(7000) }))).toBe(true);
    expect(has(card(after, 'Ben'), t('negotiationPanel.agreedAtAmount', { amount: money(7000) }))).toBe(true);
  });

  it('CONTROL-B20686BCECCA CONTROL-5272E86F5E4F CONTROL-01A672CE372B the seller’s Counter sends the typed amount on that thread through the respond action', async () => {
    let tree = asSeller([BEN, CLEO]);
    await click(byName(card(tree, 'Ben'), t('negotiation.counter'), 'button'));
    tree = asSeller([BEN, CLEO]);
    const amount = inputLabelled(card(tree, 'Ben'), 'fieldName.counterofferAmount');
    expect(amount.props.value).toBe(String(suggestedCounterCents(7000, ASK) / 100));
    // Only Ben's card opened its box.
    expect(nodes(card(tree, 'Cleo')).some((n) => n.type === 'input')).toBe(false);
    change(amount, '91.25');
    tree = asSeller([BEN, CLEO]);
    await click(byName(card(tree, 'Ben'), t('negotiation.send'), 'button'));
    expect(spies.respond).toHaveBeenCalledTimes(1);
    expect(spies.respond).toHaveBeenCalledWith({ negotiationId: 'neg-ben', action: 'counter', amountCents: 9125 });
    expect(spies.offer).not.toHaveBeenCalled();
    expect(h.toasts.success).toEqual([t('negotiationPanel.counterSent')]);
    expect(spies.refresh).toHaveBeenCalledTimes(1);
    expect(nodes(card(asSeller([BEN, CLEO]), 'Ben')).some((n) => n.type === 'input')).toBe(false);
  });

  it('CONTROL-01A672CE372B the seller’s counter Send refuses a zero amount, and shows a refused counter’s error', async () => {
    await click(byName(card(asSeller([BEN]), 'Ben'), t('negotiation.counter'), 'button'));
    change(inputLabelled(asSeller([BEN]), 'fieldName.counterofferAmount'), '0');
    await click(byName(asSeller([BEN]), t('negotiation.send'), 'button'));
    expect(spies.respond).not.toHaveBeenCalled();
    expect(h.toasts.error).toEqual([t('negotiationPanel.enterAValidCounterAmount')]);

    spies.respond.mockResolvedValue({ ok: false, error: 'That offer is at or above the asking price.' });
    change(inputLabelled(asSeller([BEN]), 'fieldName.counterofferAmount'), '150');
    await click(byName(asSeller([BEN]), t('negotiation.send'), 'button'));
    expect(spies.respond).toHaveBeenCalledWith({ negotiationId: 'neg-ben', action: 'counter', amountCents: 15000 });
    expect(h.toasts.error).toEqual([t('negotiationPanel.enterAValidCounterAmount'), 'That offer is at or above the asking price.']);
    expect(spies.refresh).not.toHaveBeenCalled();
    expect(inputLabelled(asSeller([BEN]), 'fieldName.counterofferAmount').props.value).toBe('150');
  });

  it('CONTROL-38D428D0CA6D Decline declines that buyer’s thread, says so and refreshes', async () => {
    const tree = asSeller([BEN, CLEO]);
    await click(byName(card(tree, 'Cleo'), t('negotiation.decline'), 'button'));
    expect(spies.asked).toEqual([{
      title: t('negotiationPanel.declineOfferQ', { name: 'Cleo', amount: money(9500) }),
      body: t('confirm.cannotBeUndone'),
      confirmLabel: t('negotiation.decline'),
    }]);
    expect(spies.respond).toHaveBeenCalledTimes(1);
    expect(spies.respond).toHaveBeenCalledWith({ negotiationId: 'neg-cleo', action: 'decline', amountCents: undefined, listingId: undefined });
    expect(h.toasts.success).toEqual([t('negotiationPanel.offerDeclined')]);
    expect(spies.refresh).toHaveBeenCalledTimes(1);
    // The page lists the owner's open and agreed threads, so Cleo's card goes.
    const after = asSeller([BEN]);
    expect(nodes(after).filter((n) => n.type === 'div' && n.key === 'neg-cleo')).toHaveLength(0);
    expect(has(after, 'Cleo')).toBe(false);
  });

  it('CONTROL-38D428D0CA6D Decline asks first, and a cancelled ask declines nothing and keeps the buyer’s card', async () => {
    h.confirmAnswer = false;
    await click(byName(card(asSeller([BEN, CLEO]), 'Ben'), t('negotiation.decline'), 'button'));
    expect(spies.asked.map((a) => a.title)).toEqual([t('negotiationPanel.declineOfferQ', { name: 'Ben', amount: money(7000) })]);
    expect(spies.respond).not.toHaveBeenCalled();
    expect(h.toasts.success).toEqual([]);
    expect(spies.refresh).not.toHaveBeenCalled();
    expect(allByName(card(asSeller([BEN, CLEO]), 'Ben'), t('negotiation.decline'), 'button')).toHaveLength(1);
  });
});
