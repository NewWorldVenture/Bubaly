// components/wallet/card-reveal-modal.tsx — the dialog a parent opens from
// Wallet → Cards → Reveal. It asks the server for the card's Stripe ids,
// loads Stripe.js, mints an ephemeral-key nonce, asks the server for the
// ephemeral key, and mounts Stripe's Issuing display Elements (number, expiry,
// CVC) into its own boxes. It has one control: the dialog itself, which the
// parent closes through its onClose.
//
// The REAL CardRevealModal, rendered with tests/helpers/module-harness.tsx,
// inside a host that owns the "revealing" state the way MoneyCardsView does.
// Only module boundaries are replaced: the money server actions, Stripe.js,
// the locale provider and the Modal primitive (a plain dialog element that
// carries the real onClose).
import { createElement, useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { has, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const actions = vi.hoisted(() => ({ prepareCardRevealAction: vi.fn(), createCardRevealAction: vi.fn() }));
const stripeJs = vi.hoisted(() => ({ loadStripe: vi.fn() }));

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/app/(app)/money/actions', () => actions);
vi.mock('@stripe/stripe-js', () => stripeJs);
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);

const { CardRevealModal } = await import('@/components/wallet/card-reveal-modal');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);

const CARD_ID = 'card-7d1e';
const PREP = { stripeCardId: 'ic_live_mia', publishableKey: 'pk_test_family', stripeAccount: 'acct_family' };
const NONCE = 'ephkn_pub_mia';
const KEY = { ephemeralKeySecret: 'ek_test_secret_mia', ...PREP };

type FakeElement = { kind: string; options: Record<string, unknown>; mount: ReturnType<typeof vi.fn>; destroy: ReturnType<typeof vi.fn> };

function fakeStripe() {
  const created: FakeElement[] = [];
  const stripe = {
    createEphemeralKeyNonce: vi.fn(async () => ({ nonce: NONCE })),
    elements: vi.fn(() => ({
      create: (kind: string, options: Record<string, unknown>) => {
        const element: FakeElement = { kind, options, mount: vi.fn(), destroy: vi.fn() };
        created.push(element);
        return element;
      },
    })),
  };
  return { stripe, created };
}

// The parent: it shows the dialog while `revealing` is set, and its onClose
// clears it — exactly MoneyCardsView's `onClose={() => setRevealing(null)}`.
function Host() {
  const [revealing, setRevealing] = useState<{ cardId: string; childName: string } | null>({ cardId: CARD_ID, childName: 'Mia' });
  return createElement('main', null, revealing
    ? createElement(CardRevealModal, { cardId: revealing.cardId, childName: revealing.childName, onClose: () => setRevealing(null) })
    : null);
}

const screen = () => render(h.hooks, createElement(Host));
const dialogs = (tree: ReturnType<typeof screen>) => nodes(tree).filter((node) => node.props.role === 'dialog');
const panel = (tree: ReturnType<typeof screen>): Node => {
  const found = nodes(tree).find((node) => String(node.props.className ?? '').split(' ').some((c) => c === 'block' || c === 'hidden')
    && has(node, t('cardRevealModal.cardNumber')));
  if (!found) throw new Error('no card panel');
  return found;
};
// Mount (which starts the reveal), let the chain finish, and paint again.
async function settled(): Promise<ReturnType<typeof screen>> {
  if (!h.hooks.byPath.size) screen();
  for (let i = 0; i < 5; i++) await settle();
  return screen();
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  actions.prepareCardRevealAction.mockReset();
  actions.createCardRevealAction.mockReset();
  stripeJs.loadStripe.mockReset();
});

describe('the card reveal dialog', () => {
  it('CONTROL-77CF45C5D937 the dialog is named for the child, reveals the card through Stripe, and its close removes it', async () => {
    const { stripe, created } = fakeStripe();
    actions.prepareCardRevealAction.mockResolvedValue({ ok: true, data: PREP });
    actions.createCardRevealAction.mockResolvedValue({ ok: true, data: KEY });
    stripeJs.loadStripe.mockResolvedValue(stripe);

    // First paint: the dialog, named for the child, says it is opening a session.
    let tree = screen();
    expect(dialogs(tree)).toHaveLength(1);
    const dialog = dialogs(tree)[0];
    expect(dialog.props['aria-label']).toBe("Mia's card details");
    expect(text(dialog)).toContain(t('cardRevealModal.openingASecureSession'));
    expect(String(panel(tree).props.className)).toBe('hidden');

    tree = await settled();
    // The chain, in order and with this card's values.
    expect(actions.prepareCardRevealAction).toHaveBeenCalledTimes(1);
    expect(actions.prepareCardRevealAction).toHaveBeenCalledWith(CARD_ID);
    expect(stripeJs.loadStripe).toHaveBeenCalledWith('pk_test_family', { stripeAccount: 'acct_family' });
    expect(stripe.createEphemeralKeyNonce).toHaveBeenCalledWith({ issuingCard: 'ic_live_mia' });
    expect(actions.createCardRevealAction).toHaveBeenCalledWith({ cardId: CARD_ID, nonce: NONCE });
    expect(created.map((element) => element.kind)).toEqual([
      'issuingCardNumberDisplay', 'issuingCardExpiryDisplay', 'issuingCardCvcDisplay',
    ]);
    for (const element of created) {
      expect(element.options).toMatchObject({ issuingCard: 'ic_live_mia', ephemeralKeySecret: 'ek_test_secret_mia', nonce: NONCE });
      expect(element.mount).toHaveBeenCalledTimes(1);
      expect(element.destroy).not.toHaveBeenCalled();
    }

    // The screen: the card panel is shown, the spinner and any error are gone.
    const open = dialogs(tree)[0];
    expect(has(open, t('cardRevealModal.openingASecureSession'))).toBe(false);
    expect(String(panel(tree).props.className)).toBe('block');
    expect(text(open)).toContain(t('cardRevealModal.cardNumber'));
    expect(text(open)).toContain(t('cardRevealModal.expires'));
    expect(text(open)).toContain(t('cardRevealModal.shownViaStripesSecureDisplayThe'));

    // The dialog's own onClose (what its close button, Escape and the scrim call).
    await (open.props.onClose as () => void)();
    tree = screen();
    expect(dialogs(tree)).toHaveLength(0);
    expect(has(tree, t('cardRevealModal.cardNumber'))).toBe(false);
  });

  it('the dialog shows the server refusal when the reveal cannot be prepared, and still closes', async () => {
    actions.prepareCardRevealAction.mockResolvedValue({ ok: false, error: 'Only parents can reveal a card.' });

    let tree: ReturnType<typeof screen> = await settled();
    expect(actions.prepareCardRevealAction).toHaveBeenCalledWith(CARD_ID);
    expect(stripeJs.loadStripe).not.toHaveBeenCalled();
    expect(actions.createCardRevealAction).not.toHaveBeenCalled();
    const dialog = dialogs(tree)[0];
    expect(text(dialog)).toContain('Only parents can reveal a card.');
    expect(has(dialog, t('cardRevealModal.openingASecureSession'))).toBe(false);
    expect(String(panel(tree).props.className)).toBe('hidden');

    await (dialog.props.onClose as () => void)();
    tree = screen();
    expect(dialogs(tree)).toHaveLength(0);
  });

  it('the dialog shows the key refusal and mounts no card Elements when the ephemeral key is refused', async () => {
    const { stripe, created } = fakeStripe();
    actions.prepareCardRevealAction.mockResolvedValue({ ok: true, data: PREP });
    actions.createCardRevealAction.mockResolvedValue({ ok: false, error: 'Missing reveal session.' });
    stripeJs.loadStripe.mockResolvedValue(stripe);

    const tree = await settled();
    expect(actions.createCardRevealAction).toHaveBeenCalledWith({ cardId: CARD_ID, nonce: NONCE });
    expect(created).toHaveLength(0);
    expect(text(dialogs(tree)[0])).toContain('Missing reveal session.');
    expect(String(panel(tree).props.className)).toBe('hidden');
  });

  it('the dialog destroys every Element it mounted when a later mount fails, and says the reveal failed', async () => {
    const { stripe, created } = fakeStripe();
    actions.prepareCardRevealAction.mockResolvedValue({ ok: true, data: PREP });
    actions.createCardRevealAction.mockResolvedValue({ ok: true, data: KEY });
    stripeJs.loadStripe.mockResolvedValue(stripe);
    const realElements = stripe.elements;
    stripe.elements = vi.fn(() => {
      const factory = realElements();
      return {
        create: (kind: string, options: Record<string, unknown>) => {
          const element = factory.create(kind, options);
          if (kind === 'issuingCardCvcDisplay') element.mount.mockImplementation(() => { throw new Error('CVC frame blocked'); });
          return element;
        },
      };
    });

    const tree = await settled();
    expect(created.map((element) => element.kind)).toEqual([
      'issuingCardNumberDisplay', 'issuingCardExpiryDisplay', 'issuingCardCvcDisplay',
    ]);
    for (const element of created) expect(element.destroy).toHaveBeenCalledTimes(1);
    expect(text(dialogs(tree)[0])).toContain('CVC frame blocked');
    expect(String(panel(tree).props.className)).toBe('hidden');
  });
});
