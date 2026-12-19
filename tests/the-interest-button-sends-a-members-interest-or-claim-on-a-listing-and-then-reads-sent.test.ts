// components/marketplace/interest-button.tsx — the one call to action on a
// listing's page (/marketplace/item/<id>). "I'm interested" on a sale or a
// rental, "I have this" on a wanted post, "Claim it" on everything else: one
// press writes the member's open marketplace_offers row, and the button then
// reads "Interest sent" / "Claim sent" with nothing left to press. It is
// disabled and reads "Sending…" while the write is in flight, and a refusal
// leaves it in place with the server's sentence in a toast. A press that never
// reaches the server says so too, and the button follows the page: when the
// page's answer changes (the seller declined, the member reached out from
// another tab) the button changes with it.
//
// Guard: the button has no role check of its own. The page mounts it only for
// a non-guest member of the listing's own family who is not its owner, on an
// open listing that is not an auction (the two page lines pinned below), and
// makeOfferAction refuses each of those again (app/(app)/marketplace/
// actions.ts: guest, another family's listing, the member's own listing, an
// auction, a closed listing, a second open offer).
//
// The REAL InterestButton and the REAL Button it draws, rendered with
// tests/helpers/module-harness.tsx, and the REAL makeOfferAction behind it,
// writing to an InMemorySupabase. Only module boundaries are replaced: the
// server's database client, its signed-in context, next/cache, the two
// translators (both a real catalogue, en-US unless a test picks another), the
// toast provider and React's hooks (slots).
import { readFileSync } from 'node:fs';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Check, HandHeart } from 'lucide-react';
import { createInMemorySupabase, withFaults, type FaultCall, type InMemorySupabase, type Row } from './helpers/in-memory-supabase';
import { byName, click, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

type Result = { ok: true } | { ok: false; error: string };
type Actions = typeof import('@/app/(app)/marketplace/actions');
type LocaleCode = import('@/lib/i18n/locales').LocaleCode;

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());
const server = vi.hoisted(() => ({
  /** The signed-in member, as requireUserContext reports them. */
  role: 'parent',
  memberId: 'member-1',
  /** The reader's language, for the button's translator. */
  locale: 'en-US' as LocaleCode,
  /** The real actions, behind the spy the button calls. */
  real: null as unknown as Actions,
  makeOffer: vi.fn<(listingId: string) => Promise<Result>>(),
  revalidatePath: vi.fn<(path: string) => void>(),
  /** Anything a press let reject out of the transition (React hands it to the error boundary). */
  escaped: [] as unknown[],
}));

// `useTransition` as React runs an async action: pending until the action's
// promise settles. The shared harness's version is never pending, and this
// button is disabled on `pending`.
vi.mock('react', async (original) => {
  const react = (await import('./helpers/hook-slots')).withHookSlots(await original<typeof import('react')>(), h.hooks);
  return {
    ...react,
    useTransition: () => {
      const [running, setRunning] = react.useState(0);
      return [running > 0, (action: () => unknown) => {
        setRunning((n) => n + 1);
        void Promise.resolve().then(action)
          .catch((error: unknown) => { server.escaped.push(error); })
          .finally(() => setRunning((n) => n - 1));
      }];
    },
  };
});
// The real Button. It is a forwardRef, which the harness does not call, so its
// own render function is called here: what comes back is the <button> it draws.
vi.mock('@/components/ui/button', async (original) => {
  const real = await original<typeof import('@/components/ui/button')>();
  const draw = (real.Button as unknown as { render: (props: Record<string, unknown>, ref: null) => ReactNode }).render;
  return { ...real, Button: function Button(props: Record<string, unknown>) { return draw(props, null); } };
});
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
// The real catalogue of the reader's language, with production's lookup: a key
// the catalogue lacks renders as the key.
vi.mock('@/components/i18n/locale-provider', async () => {
  const { getMessages, translate } = await import('@/lib/i18n/messages');
  return {
    ...(await import('./helpers/module-harness')).localeProviderModule(h),
    useTranslations: () => (key: string, params?: Record<string, string | number>) => translate(getMessages(server.locale), key, params),
  };
});
// The server side of the action.
vi.mock('@/lib/supabase/server', () => ({ createServer: async () => h.db, createServiceClient: () => h.db }));
vi.mock('@/lib/supabase/auth', () => ({
  requireUserContext: async () => ({
    user: { id: h.app.userId }, memberships: [],
    active: { familyId: h.app.familyId, role: server.role, member: { id: server.memberId, family_id: h.app.familyId } },
  }),
}));
vi.mock('next/cache', () => ({ revalidatePath: server.revalidatePath }));
vi.mock('@/lib/i18n/server', async () => {
  const { SOURCE_MESSAGES, translate } = await import('@/lib/i18n/messages');
  return { getTranslations: async () => (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params) };
});
vi.mock('@/app/(app)/marketplace/actions', async (original) => {
  server.real = await original<Actions>();
  return { ...server.real, makeOfferAction: server.makeOffer };
});

const { InterestButton } = await import('@/components/marketplace/interest-button');

const FAMILY = h.app.familyId;
const OTHER_FAMILY = '0e0e0e0e-0000-4000-8000-000000000002';
const DESK = '1a1a1a1a-0000-4000-8000-000000000001';
const STROLLER = '1a1a1a1a-0000-4000-8000-000000000002';
const LADDER = '1a1a1a1a-0000-4000-8000-000000000003';
const NEIGHBOURS_BIKE = '1a1a1a1a-0000-4000-8000-000000000004';

const listing = (over: Row): Row => ({
  family_id: FAMILY, member_id: 'member-2', title: 'Oak desk', kind: 'sell', category: 'furniture',
  price_cents: 4_000, rent_period: null, status: 'available', sale_format: 'fixed', created_by: 'user-2', ...over,
});
const offer = (over: Row): Row => ({
  family_id: FAMILY, listing_id: DESK, member_id: 'member-3', kind: 'interest', amount_cents: 4_000, status: 'open', created_by: 'user-3', ...over,
});

let db: InMemorySupabase;
let faultOn: ((table: string, calls: FaultCall[]) => { code?: string; message: string } | null) | null;
const logged = vi.spyOn(console, 'error');

beforeEach(() => {
  resetHookSlots(h.hooks);
  // 0120_marketplace.sql: an offer is 'open' until its listing's owner answers.
  db = createInMemorySupabase({ defaults: { marketplace_offers: { status: 'open' } } });
  db.seed('marketplace_listings', [
    listing({ id: DESK }),
    listing({ id: STROLLER, title: 'Stroller', kind: 'free', price_cents: 0 }),
    listing({ id: LADDER, title: 'A tall ladder', kind: 'wanted', price_cents: 0 }),
    listing({ id: NEIGHBOURS_BIKE, family_id: OTHER_FAMILY, member_id: 'member-9', title: 'Bike', price_cents: 9_000 }),
  ]);
  faultOn = null;
  h.db = withFaults(db, (table, calls) => faultOn?.(table, calls) ?? null);
  h.toasts = { success: [], error: [] };
  server.role = 'parent';
  server.memberId = 'member-1';
  server.locale = 'en-US';
  server.escaped = [];
  server.revalidatePath.mockReset();
  server.makeOffer.mockReset().mockImplementation(server.real.makeOfferAction);
  logged.mockReset().mockImplementation(() => {});
});
// Nothing a press starts may reject out of the transition unseen.
afterEach(() => { expect(server.escaped).toEqual([]); });

type ButtonProps = { listingId: string; label: string; sentLabel: string; alreadySent: boolean };

/** The listing's button, mounted once per test: a second call is the same button re-rendered. */
const screen = (props: ButtonProps) => render(h.hooks, createElement(InterestButton, props));

const PAGE = readFileSync('app/(app)/marketplace/item/[id]/page.tsx', 'utf8');

/**
 * What app/(app)/marketplace/item/[id]/page.tsx hands the button right now:
 * the two labels its kind earns, and whether this member has an open offer on
 * the listing.
 */
function fromPage(listingId: string): ButtonProps {
  const row = db.table('marketplace_listings').find((candidate) => candidate.id === listingId);
  if (!row) throw new Error(`no listing ${listingId}`);
  const kind = row.kind;
  const openOfferRows = db.table('marketplace_offers').filter((o) => o.listing_id === listingId && o.status === 'open');
  return {
    listingId,
    label: kind === 'sell' || kind === 'rent' ? "I'm interested" : kind === 'wanted' ? 'I have this' : 'Claim it',
    sentLabel: kind === 'sell' || kind === 'rent' ? 'Interest sent' : 'Claim sent',
    alreadySent: openOfferRows.some((o) => o.member_id === server.memberId),
  };
}

const buttons = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'button');
const pressable = (tree: ReactNode) => nodes(tree).filter((node) => typeof node.props.onClick === 'function');
const ICONS: unknown[] = [Check, HandHeart];
const icons = (tree: ReactNode) => nodes(tree).map((node) => node.type as unknown).filter((type) => ICONS.includes(type));
/** This member's offers on a listing, as the table holds them. */
const mine = (listingId: string) => db.table('marketplace_offers').filter((o) => o.listing_id === listingId && o.member_id === server.memberId);

/** The one button on screen, which must be the one named `name`. */
function only(tree: ReactNode, name: string): Node {
  const button = byName(tree, name, 'button');
  expect(buttons(tree)).toEqual([button]);
  expect(pressable(tree)).toEqual([button]);
  // Its accessible name is its own words: nothing overrides them.
  expect(button.props['aria-label']).toBeUndefined();
  expect(text(button).trim()).toBe(name);
  expect(icons(button)).toEqual([HandHeart]);
  return button;
}

/** The label that replaces the button: the words, a tick, and nothing to press. */
function expectSent(tree: ReactNode, words: string) {
  expect(buttons(tree)).toEqual([]);
  expect(pressable(tree)).toEqual([]);
  expect(text(tree).trim()).toBe(words);
  expect(icons(tree)).toEqual([Check]);
}

/** A promise the test resolves by hand, to look at the screen mid-flight. */
function gate() {
  let open!: () => void;
  const promise = new Promise<void>((resolve) => { open = resolve; });
  return { promise, open };
}

/** Press it and wait for everything the press started. */
async function press(button: Node) {
  await click(button);
  await settle();
}

/** A press the server refuses: its sentence in a toast, nothing saved, the button still there to press. */
async function expectRefused(props: ButtonProps, sentence: string) {
  const before = structuredClone(db.table('marketplace_offers'));
  await press(only(screen(props), props.label));
  expect(server.makeOffer).toHaveBeenCalledTimes(1);
  expect(server.makeOffer).toHaveBeenCalledWith(props.listingId);
  expect(await (server.makeOffer.mock.results[0].value as Promise<Result>)).toEqual({ ok: false, error: sentence });
  expect(h.toasts).toEqual({ success: [], error: [sentence] });
  expect(db.table('marketplace_offers')).toEqual(before);
  expect(server.revalidatePath).not.toHaveBeenCalled();
  const after = only(screen(props), props.label);
  expect(after.props.disabled).toBeFalsy();
}

describe('the interest button on a listing page', () => {
  it('CONTROL-2780309CF434 the I\'m interested button sends this member\'s interest in the listing at its price and then reads Interest sent', async () => {
    // Reachable: the listing page draws it with these props, for a member who may act.
    expect(PAGE).toContain('<InterestButton listingId={listing.id} label={claimLabel} sentLabel={sentLabel} alreadySent={alreadySent} />');
    expect(PAGE).toContain(') : open && ownFamily && !isAuctionListing && canAct ? (');
    expect(PAGE).toContain('const alreadySent = openOfferRows.some((o) => o.member_id === selfId);');
    // Someone else is already interested in the desk; that is not this member's.
    db.seed('marketplace_offers', [offer({ id: 'offer-of-member-3' })]);

    const before = fromPage(DESK);
    expect(before).toEqual({ listingId: DESK, label: "I'm interested", sentLabel: 'Interest sent', alreadySent: false });
    const interested = only(screen(before), "I'm interested");
    expect(interested.props.disabled).toBeFalsy();

    await press(interested);
    expect(server.makeOffer).toHaveBeenCalledTimes(1);
    expect(server.makeOffer).toHaveBeenCalledWith(DESK);
    // Saved: one open interest, this member's, on this listing, at the price they saw.
    expect(mine(DESK)).toEqual([
      expect.objectContaining({
        family_id: FAMILY, listing_id: DESK, member_id: 'member-1', kind: 'interest',
        amount_cents: 4_000, status: 'open', created_by: 'user-1',
      }),
    ]);
    expect(db.table('marketplace_offers').map((o) => o.member_id)).toEqual(['member-3', 'member-1']);
    expect(db.table('marketplace_offers').filter((o) => o.listing_id !== DESK)).toEqual([]);
    expect(server.revalidatePath.mock.calls).toEqual([[`/marketplace/item/${DESK}`], ['/marketplace/browse']]);
    expect(h.toasts).toEqual({ success: ['Interest sent'], error: [] });

    // The screen, before the page's re-render arrives and after it.
    expect(fromPage(DESK).alreadySent).toBe(true);
    for (const props of [before, fromPage(DESK)]) expectSent(screen(props), 'Interest sent');
  });

  it('CONTROL-2780309CF434 the Claim it button claims a free listing with no amount and then reads Claim sent', async () => {
    const before = fromPage(STROLLER);
    expect(before).toEqual({ listingId: STROLLER, label: 'Claim it', sentLabel: 'Claim sent', alreadySent: false });

    await press(only(screen(before), 'Claim it'));
    expect(server.makeOffer.mock.calls).toEqual([[STROLLER]]);
    expect(mine(STROLLER)).toEqual([
      expect.objectContaining({ family_id: FAMILY, listing_id: STROLLER, member_id: 'member-1', kind: 'claim', status: 'open', created_by: 'user-1' }),
    ]);
    expect(mine(STROLLER)[0].amount_cents ?? null).toBeNull();
    expect(mine(DESK)).toEqual([]);
    expect(server.revalidatePath.mock.calls).toEqual([[`/marketplace/item/${STROLLER}`], ['/marketplace/browse']]);
    expect(h.toasts).toEqual({ success: ['Claim sent'], error: [] });

    expect(fromPage(STROLLER).alreadySent).toBe(true);
    for (const props of [before, fromPage(STROLLER)]) expectSent(screen(props), 'Claim sent');
  });

  it('CONTROL-2780309CF434 the I have this button answers a wanted post with a claim and then reads Claim sent', async () => {
    const before = fromPage(LADDER);
    expect(before).toEqual({ listingId: LADDER, label: 'I have this', sentLabel: 'Claim sent', alreadySent: false });

    await press(only(screen(before), 'I have this'));
    expect(server.makeOffer.mock.calls).toEqual([[LADDER]]);
    expect(mine(LADDER)).toEqual([
      expect.objectContaining({ family_id: FAMILY, listing_id: LADDER, member_id: 'member-1', kind: 'claim', status: 'open' }),
    ]);
    expect(h.toasts).toEqual({ success: ['Claim sent'], error: [] });
    for (const props of [before, fromPage(LADDER)]) expectSent(screen(props), 'Claim sent');
  });

  it('CONTROL-2780309CF434 the button is disabled and reads Sending… while the interest is being sent, and reads Interest sent once it is saved', async () => {
    const saving = gate();
    server.makeOffer.mockImplementation(async (listingId) => { await saving.promise; return server.real.makeOfferAction(listingId); });
    const props = fromPage(DESK);
    await press(only(screen(props), "I'm interested"));

    const during = screen(props);
    const busy = byName(during, 'Sending…', 'button');
    expect(buttons(during)).toEqual([busy]);
    expect(busy.props.disabled).toBe(true);
    expect(text(during)).not.toContain("I'm interested");
    expect(text(during)).not.toContain('Interest sent');
    expect(server.makeOffer).toHaveBeenCalledTimes(1);
    expect(mine(DESK)).toEqual([]);
    expect(h.toasts).toEqual({ success: [], error: [] });

    saving.open();
    await settle();
    await settle();
    expectSent(screen(props), 'Interest sent');
    expect(mine(DESK)).toHaveLength(1);
    expect(server.makeOffer).toHaveBeenCalledTimes(1);
    expect(h.toasts).toEqual({ success: ['Interest sent'], error: [] });
  });

  it('CONTROL-2780309CF434 a member who already reached out sees Interest sent and nothing to press', () => {
    db.seed('marketplace_offers', [offer({ id: 'offer-of-member-1', member_id: 'member-1' })]);
    const props = fromPage(DESK);
    expect(props.alreadySent).toBe(true);
    expectSent(screen(props), 'Interest sent');
    expect(server.makeOffer).not.toHaveBeenCalled();
  });

  it('CONTROL-2780309CF434 a press on a listing that closed since the page drew it leaves the button and shows the server\'s reason', async () => {
    const props = fromPage(DESK);
    db.table('marketplace_listings').find((row) => row.id === DESK)!.status = 'claimed';
    await expectRefused(props, 'This listing is no longer open');
  });

  it('CONTROL-2780309CF434 a second interest from a member who already reached out elsewhere is refused and no second offer is saved', async () => {
    const props = fromPage(DESK);
    // Sent from another tab after this page drew the button.
    db.seed('marketplace_offers', [offer({ id: 'offer-of-member-1', member_id: 'member-1' })]);
    await expectRefused(props, 'You already reached out about this');
    expect(mine(DESK).map((o) => o.id)).toEqual(['offer-of-member-1']);
  });

  it('CONTROL-2780309CF434 an interest the database would not save leaves the button and says it could not be sent', async () => {
    faultOn = (table, calls) => (table === 'marketplace_offers' && calls.some((call) => call.method === 'insert')
      ? { code: 'XX000', message: 'database unavailable' } : null);
    await expectRefused(fromPage(DESK), 'Could not send the offer.');
    expect(logged).toHaveBeenCalledWith('[marketplace-action] send the offer failed', expect.objectContaining({ message: 'database unavailable' }));
  });

  it('CONTROL-2780309CF434 the server refuses a guest, the listing\'s own seller, an auction and another family\'s listing, each with its reason', async () => {
    // The page offers none of these the button; the action is the second lock.
    const cases: { arrange: () => void; listingId: string; sentence: string }[] = [
      { arrange: () => { server.role = 'guest'; }, listingId: DESK, sentence: 'Your account can’t make that change.' },
      { arrange: () => { server.memberId = 'member-2'; }, listingId: DESK, sentence: 'This is your own listing' },
      { arrange: () => { db.table('marketplace_listings').find((row) => row.id === DESK)!.sale_format = 'auction'; }, listingId: DESK, sentence: 'This is an auction: place a bid instead.' },
      { arrange: () => {}, listingId: NEIGHBOURS_BIKE, sentence: 'Listing not found.' },
    ];
    expect(cases).toHaveLength(4);
    for (const { arrange, listingId, sentence } of cases) {
      resetHookSlots(h.hooks);
      h.toasts = { success: [], error: [] };
      server.role = 'parent';
      server.memberId = 'member-1';
      db.table('marketplace_listings').find((row) => row.id === DESK)!.sale_format = 'fixed';
      server.makeOffer.mockClear();
      arrange();
      await expectRefused({ ...fromPage(listingId), alreadySent: false }, sentence);
    }
    expect(db.table('marketplace_offers')).toEqual([]);
  });
});

describe('a press that never reaches the server', () => {
  // A call that never answers (connection dropped, session gone, a new deploy)
  // rejects. It used to reject out of the transition: no message, and React
  // handed it to the route's error boundary, which took the listing page.
  it('CONTROL-2780309CF434 says the interest could not be sent, saves nothing, and leaves the button to press again', async () => {
    const dropped = new TypeError('Failed to fetch');
    server.makeOffer.mockRejectedValue(dropped);
    const props = fromPage(DESK);

    await press(only(screen(props), "I'm interested"));
    expect(server.makeOffer.mock.calls).toEqual([[DESK]]);
    expect(server.escaped).toEqual([]);
    expect(h.toasts).toEqual({ success: [], error: ['Could not send the offer.'] });
    expect(logged).toHaveBeenCalledWith('[marketplace] the interest was not sent', dropped);
    expect(mine(DESK)).toEqual([]);
    expect(server.revalidatePath).not.toHaveBeenCalled();

    // Not stuck on Sending…, and not reading sent: the same button, ready.
    const again = only(screen(props), "I'm interested");
    expect(again.props.disabled).toBeFalsy();

    // The connection is back: the next press sends it.
    server.makeOffer.mockImplementation(server.real.makeOfferAction);
    await press(again);
    expect(server.makeOffer.mock.calls).toEqual([[DESK], [DESK]]);
    expect(mine(DESK)).toEqual([expect.objectContaining({ kind: 'interest', amount_cents: 4_000, status: 'open' })]);
    expect(h.toasts).toEqual({ success: ['Interest sent'], error: ['Could not send the offer.'] });
    for (const answer of [props, fromPage(DESK)]) expectSent(screen(answer), 'Interest sent');
  });

  it('CONTROL-2780309CF434 says so in the reader\'s own language', async () => {
    const sentences: [LocaleCode, string][] = [
      ['de-DE', 'Das Angebot konnte nicht gesendet werden.'],
      ['fr-FR', 'Impossible d’envoyer l’offre.'],
    ];
    expect(sentences).toHaveLength(2);
    for (const [locale, sentence] of sentences) {
      resetHookSlots(h.hooks);
      h.toasts = { success: [], error: [] };
      server.locale = locale;
      server.makeOffer.mockReset().mockRejectedValue(new Error('An unexpected response was received from the server.'));
      const props = fromPage(STROLLER);
      await press(only(screen(props), 'Claim it'));
      expect(server.makeOffer.mock.calls).toEqual([[STROLLER]]);
      expect(server.escaped).toEqual([]);
      expect(h.toasts).toEqual({ success: [], error: [sentence] });
      expect(only(screen(props), 'Claim it').props.disabled).toBeFalsy();
    }
    expect(db.table('marketplace_offers')).toEqual([]);
  });
});

describe('the interest button follows the page', () => {
  // The listing page re-renders in place while the button stays mounted: after
  // the member's own Make an Offer or counter (components/marketplace/
  // negotiation-panel.tsx calls router.refresh()), and after this button's own
  // press (makeOfferAction revalidates the page). Each re-render hands the
  // button the page's answer again. It used to keep the one it mounted with.
  it('CONTROL-2780309CF434 once the seller declines the interest and the page says so, the I\'m interested button is back and sends a new interest', async () => {
    db.seed('marketplace_offers', [offer({ id: 'first-interest', member_id: 'member-1' })]);
    expectSent(screen(fromPage(DESK)), 'Interest sent');

    // marketplace_decline_offer, from the seller's inbox on the same listing.
    db.table('marketplace_offers').find((o) => o.id === 'first-interest')!.status = 'declined';
    const declined = fromPage(DESK);
    expect(declined.alreadySent).toBe(false);
    const again = only(screen(declined), "I'm interested");
    expect(again.props.disabled).toBeFalsy();

    await press(again);
    expect(server.makeOffer.mock.calls).toEqual([[DESK]]);
    expect(mine(DESK).map((o) => o.status)).toEqual(['declined', 'open']);
    expect(h.toasts).toEqual({ success: ['Interest sent'], error: [] });
    for (const props of [declined, fromPage(DESK)]) expectSent(screen(props), 'Interest sent');
  });

  it('CONTROL-2780309CF434 an interest sent with this button and later declined brings the button back when the page says so', async () => {
    const before = fromPage(DESK);
    await press(only(screen(before), "I'm interested"));
    // Sent: the label holds on the old answer and on the page's new one.
    const answered = fromPage(DESK);
    expect(answered.alreadySent).toBe(true);
    for (const props of [before, answered, answered]) expectSent(screen(props), 'Interest sent');

    mine(DESK)[0].status = 'declined';
    const declined = fromPage(DESK);
    expect(declined).toEqual(before);
    const again = only(screen(declined), "I'm interested");
    expect(again.props.disabled).toBeFalsy();
    expect(server.makeOffer).toHaveBeenCalledTimes(1);
  });

  it('CONTROL-2780309CF434 an interest sent from another tab reads Interest sent once the page says so, with nothing left to press', async () => {
    const before = fromPage(DESK);
    only(screen(before), "I'm interested");

    db.seed('marketplace_offers', [offer({ id: 'from-the-phone', member_id: 'member-1' })]);
    const after = fromPage(DESK);
    expect(after.alreadySent).toBe(true);
    expectSent(screen(after), 'Interest sent');
    expect(server.makeOffer).not.toHaveBeenCalled();
    expect(h.toasts).toEqual({ success: [], error: [] });
  });

  it('CONTROL-2780309CF434 a press refused because the member already reached out elsewhere gives way to Interest sent when the page re-renders', async () => {
    const before = fromPage(DESK);
    db.seed('marketplace_offers', [offer({ id: 'from-the-phone', member_id: 'member-1' })]);
    await expectRefused(before, 'You already reached out about this');

    expectSent(screen(fromPage(DESK)), 'Interest sent');
    expect(mine(DESK).map((o) => o.id)).toEqual(['from-the-phone']);
  });

  it('CONTROL-2780309CF434 a press still in flight keeps reading Sending… when the page re-renders with the same answer', async () => {
    const saving = gate();
    server.makeOffer.mockImplementation(async (listingId) => { await saving.promise; return server.real.makeOfferAction(listingId); });
    const props = fromPage(DESK);
    await press(only(screen(props), "I'm interested"));

    for (const answer of [props, fromPage(DESK)]) {
      const during = screen(answer);
      const busy = byName(during, 'Sending…', 'button');
      expect(buttons(during)).toEqual([busy]);
      expect(busy.props.disabled).toBe(true);
    }

    saving.open();
    await settle();
    await settle();
    for (const answer of [props, fromPage(DESK)]) expectSent(screen(answer), 'Interest sent');
    expect(mine(DESK)).toHaveLength(1);
  });
});
