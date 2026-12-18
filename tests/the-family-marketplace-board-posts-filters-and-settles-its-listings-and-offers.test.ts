// components/modules/marketplace-module.tsx — the family marketplace board. A
// member posts a listing (sell, rent, borrow, free, wanted, swap, donate),
// everyone filters the board by text, type and category, another member reaches
// out about a listing, and its owner edits, withdraws or removes it and accepts
// or declines the offers on it. Every control on the board and in its two
// dialogs is driven here the way a user would: click, type, pick, submit; and
// the outcome is read back from the database, the screen and the toasts.
//
// The REAL MarketplaceModule (and the real PhotoUpload and ListingImage inside
// it), rendered with tests/helpers/module-harness.tsx against an
// InMemorySupabase. Only module boundaries are replaced: the realtime hook, the
// Supabase client (tables, the three RPCs, storage), app context, toast,
// confirm, the locale provider, next/link and the UI primitives.
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_MESSAGES } from '@/lib/i18n/messages';
import { translate } from '@/lib/i18n/translate';
import { describeDbError } from '@/lib/supabase/errors';
import { createInMemorySupabase, withFaults, type FaultCall } from './helpers/in-memory-supabase';
import { allByName, byName, change, click, form, has, nodes, render, settle, submit, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/lib/hooks/use-realtime-query', async () => (await import('./helpers/module-harness')).realtimeQueryModule(h));
vi.mock('@/lib/supabase/client', async () => (await import('./helpers/module-harness')).supabaseClientModule(h));
vi.mock('@/components/app/app-context', async () => (await import('./helpers/module-harness')).appContextModule(h));
vi.mock('@/components/ui/toast', async () => (await import('./helpers/module-harness')).toastModule(h));
vi.mock('@/components/ui/confirm', async () => (await import('./helpers/module-harness')).confirmModule(h));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));
vi.mock('@/components/ui/button', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/modal', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/input', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/avatar', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/ui/states', async () => (await import('./helpers/module-harness')).ui);
vi.mock('@/components/app/page-header', async () => (await import('./helpers/module-harness')).ui);
vi.mock('next/link', async () => ({ default: (await import('./helpers/module-harness')).ui.Link }));

const { MarketplaceModule } = await import('@/components/modules/marketplace-module');

const t = (key: string, params?: Record<string, string | number>) => translate(SOURCE_MESSAGES, key, params);
const FAMILY = '0f0f0f0f-0000-4000-8000-000000000001';
const USER = '11111111-1111-4111-8111-111111111111';
const ORIGIN = 'https://project.supabase.invalid';
const BUCKET = 'marketplace-photos';
const fail = { code: 'XX000', message: 'database unavailable' };
const failed = describeDbError(fail);

const ADA = { id: 'member-1', display_name: 'Ada', role: 'parent', is_active: true, color: null, birthday: null };
const BEN = { id: 'member-2', display_name: 'Ben', role: 'parent', is_active: true, color: null, birthday: null };

// Ada (the viewer) owns the bike; Ben owns the rest.
const BIKE = { id: 'l-bike', member_id: 'member-1', title: 'Balance bike', kind: 'sell', category: 'toys', price_cents: 4500, created_at: '2026-10-04T00:00:00Z' };
const DRILL = { id: 'l-drill', member_id: 'member-2', title: 'Cordless drill', kind: 'rent', category: 'tools', price_cents: 500, rent_period: 'day', condition: 'good', location: 'Garage shelf', created_at: '2026-10-03T00:00:00Z' };
const BOOKS = { id: 'l-books', member_id: 'member-2', title: 'Picture books', kind: 'free', category: 'books', created_at: '2026-10-02T00:00:00Z' };
const SEAT = { id: 'l-seat', member_id: 'member-2', title: 'Car seat', kind: 'wanted', category: 'baby', created_at: '2026-10-01T00:00:00Z' };
const OFFER = { id: 'o-1', listing_id: 'l-bike', member_id: 'member-2', kind: 'interest', amount_cents: 4000, message: 'Can collect Friday', created_at: '2026-10-05T00:00:00Z' };

let db: ReturnType<typeof createInMemorySupabase>;
let faultOn: ((table: string, calls: FaultCall[]) => { code?: string; message: string } | null) | null;
let rpcCalls: { name: string; args: Record<string, unknown> }[];
/** An RPC that answers this error instead of doing its work. */
let rpcError: Record<string, string>;
/** Run while an RPC is in flight, to read the screen mid-request. */
let duringRpc: (() => void) | null;

/** What the three functions do to the rows, so a re-read shows their effect. */
function rpc(name: string, work: (args: Record<string, unknown>) => void) {
  return (args: Record<string, unknown>) => {
    rpcCalls.push({ name, args });
    duringRpc?.();
    if (rpcError[name]) throw new Error(rpcError[name]);
    work(args);
    return null;
  };
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  rpcCalls = []; rpcError = {}; duringRpc = null; faultOn = null;
  db = createInMemorySupabase({
    defaults: {
      marketplace_listings: {
        family_id: FAMILY, status: 'available', sale_format: 'fixed', bid_count: 0, description: null, condition: null,
        rent_period: null, photo_url: null, location: null, claimed_by: null, price_cents: 0, category: 'other',
      },
      marketplace_offers: { family_id: FAMILY, status: 'open', message: null, amount_cents: null },
    },
    rpc: {
      marketplace_set_listing_status: rpc('marketplace_set_listing_status', (args) => {
        for (const row of db.table('marketplace_listings')) if (row.id === args.p_listing) row.status = args.p_status;
      }),
      marketplace_accept_offer: rpc('marketplace_accept_offer', (args) => {
        const offer = db.table('marketplace_offers').find((row) => row.id === args.p_offer)!;
        for (const row of db.table('marketplace_offers')) {
          if (row.listing_id === offer.listing_id && row.status === 'open') row.status = row === offer ? 'accepted' : 'declined';
        }
        for (const row of db.table('marketplace_listings')) {
          if (row.id === offer.listing_id) Object.assign(row, { status: 'claimed', claimed_by: offer.member_id });
        }
      }),
      marketplace_decline_offer: rpc('marketplace_decline_offer', (args) => {
        for (const row of db.table('marketplace_offers')) if (row.id === args.p_offer) row.status = 'declined';
      }),
    },
  });
  h.db = withFaults(db, (table, calls) => faultOn?.(table, calls) ?? null);
  h.rows = {}; h.readErrors = {}; h.refreshes = []; h.calls = []; h.fault = null;
  h.storage = { objects: new Map(), refused: new Set() };
  h.toasts = { success: [], error: [] }; h.confirmAnswer = true; h.timeZone = 'UTC';
  h.app.members = [ADA, BEN];
  h.app.selfMember = ADA;
  h.app.userId = USER;
  Object.assign(h.app, { role: 'parent' });
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', ORIGIN);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

const screen = (props: Record<string, unknown> = {}) => render(h.hooks, createElement(MarketplaceModule, props));
const dialogs = (tree: ReactNode) => nodes(tree).filter((node) => node.props.role === 'dialog');
const dialogTitles = (tree: ReactNode) => dialogs(tree).map((node) => node.props['aria-label']);
const listingRows = () => db.table('marketplace_listings');
const offerRows = () => db.table('marketplace_offers');
const wrote = (table: string, method: string) => (name: string, calls: FaultCall[]) => name === table && calls.some((c) => c.method === method);
const stored = () => [...(h.storage.objects.get(BUCKET) ?? [])];

/** One listing's card (or one offer's row): the element keyed by its id. */
function keyed(tree: ReactNode, id: string): Node {
  const found = nodes(tree).find((node) => node.key === id);
  if (!found) throw new Error(`nothing on screen for ${id}`);
  return found;
}
/** The listing titles on the board, in the order shown. */
const board = (tree: ReactNode) => allByName(tree, /^View /, 'a').map((node) => String(node.props['aria-label']).slice(5));
const buttonTexts = (tree: ReactNode) => nodes(tree).filter((node) => node.type === 'button').map((node) => (node.props['aria-label'] as string | undefined) ?? text(node).trim());

/** The control a Field wraps, found by the label the user reads. */
function field(tree: ReactNode, label: string): Node {
  const wrapper = nodes(tree).find((node) => node.type === 'label' && Array.isArray(node.props.children) && node.props.children[0] === label);
  if (!wrapper) throw new Error(`no field labelled ${label}`);
  const control = nodes(wrapper.props.children as ReactNode).find((node) => node.type === 'input' || node.type === 'select' || node.type === 'textarea');
  if (!control) throw new Error(`field ${label} holds no control`);
  return control;
}
const options = (select: Node) => nodes(select.props.children as ReactNode).filter((node) => node.type === 'option').map((node) => node.props.value);
const inForm = (tree: ReactNode, control: Node) => nodes(form(tree).props.children as ReactNode).includes(control);

function seedBoard() {
  db.seed('marketplace_listings', [BIKE, DRILL, BOOKS, SEAT]);
}
/** Open the post dialog from the header button and give the listing a title. */
async function postDialog(title = 'Scooter'): Promise<ReactNode> {
  await click(byName(screen(), t('marketplace.postAListing'), 'button'));
  change(field(screen(), t('marketplace.whatIsIt')), title);
  return screen();
}
const posted = (title = 'Scooter') => listingRows().find((row) => row.title === title);

describe('the family marketplace board', () => {
  describe('the header and the filters', () => {
    it('CONTROL-BA8016D70FEC the header Post a listing button opens a blank post dialog, and a guest is not offered it', async () => {
      seedBoard();
      const tree = screen();
      expect(dialogs(tree)).toHaveLength(0);
      await click(byName(tree, t('marketplace.postAListing'), 'button'));
      const open = screen();
      expect(dialogTitles(open)).toEqual([t('dialogTitle.postAListing')]);
      expect(field(open, t('marketplace.whatIsIt')).props.value).toBe('');
      expect(field(open, t('marketplace.type')).props.value).toBe('sell');
      expect(field(open, t('marketplace.category')).props.value).toBe('other');

      resetHookSlots(h.hooks);
      Object.assign(h.app, { role: 'guest' });
      expect(allByName(screen(), t('marketplace.postAListing'), 'button')).toHaveLength(0);
    });

    it('CONTROL-13671027B450 an empty board offers its own Post a listing button, which opens the post dialog, and a guest is not offered it', async () => {
      const empty = screen();
      expect(has(empty, t('marketplace.nothingOnTheBoardYet'))).toBe(true);
      const buttons = allByName(empty, t('marketplace.postAListing'), 'button');
      // The header's, then the empty state's.
      expect(buttons).toHaveLength(2);
      await click(buttons[1]);
      expect(dialogTitles(screen())).toEqual([t('dialogTitle.postAListing')]);

      resetHookSlots(h.hooks);
      Object.assign(h.app, { role: 'guest' });
      const guest = screen();
      expect(has(guest, t('marketplace.nothingOnTheBoardYet'))).toBe(true);
      expect(allByName(guest, t('marketplace.postAListing'), 'button')).toHaveLength(0);
    });

    it('CONTROL-F90AB96A51F5 typing in the search box keeps only the listings whose title matches', () => {
      seedBoard();
      const tree = screen();
      expect(board(tree)).toEqual(['Balance bike', 'Cordless drill', 'Picture books', 'Car seat']);
      expect(has(tree, '4 available · 4 shown')).toBe(true);
      const search = nodes(tree).find((node) => node.type === 'input' && node.props.placeholder === t('marketplace.searchListings'))!;
      expect(search.props).toMatchObject({ value: '', inputMode: 'search' });

      change(search, 'DRILL');
      const narrowed = screen();
      expect(board(narrowed)).toEqual(['Cordless drill']);
      expect(has(narrowed, '4 available · 1 shown')).toBe(true);
      expect(nodes(narrowed).find((node) => node.props.placeholder === t('marketplace.searchListings'))!.props.value).toBe('DRILL');

      change(search, 'nothing like this');
      const none = screen();
      expect(board(none)).toEqual([]);
      expect(has(none, t('marketplace.nothingOnTheBoardYet'))).toBe(true);
    });

    it('CONTROL-8A75F0F75240 each type chip keeps only the listings of that type', async () => {
      seedBoard();
      db.seed('marketplace_listings', [
        { id: 'l-tent', member_id: 'member-2', title: 'Tent', kind: 'borrow', created_at: '2026-09-03T00:00:00Z' },
        { id: 'l-cards', member_id: 'member-2', title: 'Trading cards', kind: 'swap', created_at: '2026-09-02T00:00:00Z' },
        { id: 'l-coats', member_id: 'member-2', title: 'Winter coats', kind: 'donate', created_at: '2026-09-01T00:00:00Z' },
      ]);
      const shown: Record<string, string[]> = {};
      const chips = ['For sale', 'For rent', 'To borrow', 'Free', 'Wanted', 'Swap', 'Donate'];
      for (const chip of chips) {
        await click(byName(screen(), chip, 'button'));
        shown[chip] = board(screen());
      }
      expect(shown).toEqual({
        'For sale': ['Balance bike'], 'For rent': ['Cordless drill'], 'To borrow': ['Tent'], Free: ['Picture books'],
        Wanted: ['Car seat'], Swap: ['Trading cards'], Donate: ['Winter coats'],
      });
    });

    it('CONTROL-6AC2A4301DEF the All chip lifts the type filter and shows every listing again', async () => {
      seedBoard();
      await click(byName(screen(), 'For rent', 'button'));
      const filtered = screen();
      expect(board(filtered)).toEqual(['Cordless drill']);

      await click(byName(filtered, 'All', 'button'));
      expect(board(screen())).toEqual(['Balance bike', 'Cordless drill', 'Picture books', 'Car seat']);
    });

    it('CONTROL-64FD384FEB36 each category chip keeps only the listings in that category, together with the type chip', async () => {
      seedBoard();
      await click(byName(screen(), 'Tools', 'button'));
      expect(board(screen())).toEqual(['Cordless drill']);
      await click(byName(screen(), 'Baby', 'button'));
      expect(board(screen())).toEqual(['Car seat']);
      await click(byName(screen(), 'Toys', 'button'));
      expect(board(screen())).toEqual(['Balance bike']);
      await click(byName(screen(), 'Books', 'button'));
      expect(board(screen())).toEqual(['Picture books']);

      // Both rows of chips apply at once: books that are for rent — none.
      await click(byName(screen(), 'For rent', 'button'));
      expect(board(screen())).toEqual([]);
    });

    it('CONTROL-E96B06F1932A the All categories chip lifts the category filter', async () => {
      seedBoard();
      await click(byName(screen(), 'Tools', 'button'));
      const filtered = screen();
      expect(board(filtered)).toEqual(['Cordless drill']);

      await click(byName(filtered, t('marketplace.allCategories'), 'button'));
      expect(board(screen())).toEqual(['Balance bike', 'Cordless drill', 'Picture books', 'Car seat']);
    });

    it('CONTROL-9F6D01E456E4 a filter chip is a button, and the chosen chip of each row is the one drawn as selected', async () => {
      seedBoard();
      const selected = (tree: ReactNode) => nodes(tree)
        .filter((node) => node.type === 'button' && String(node.props.className ?? '').includes('bg-brand text-white'))
        .map((node) => text(node));
      expect(selected(screen())).toEqual(['All', t('marketplace.allCategories')]);

      const rent = byName(screen(), 'For rent', 'button');
      expect(rent.type).toBe('button');
      await click(rent);
      await click(byName(screen(), 'Tools', 'button'));
      expect(selected(screen())).toEqual(['For rent', 'Tools']);
    });

    it('the board opens on the filters the page was given', () => {
      seedBoard();
      expect(board(screen({ initialKind: 'free' }))).toEqual(['Picture books']);
      resetHookSlots(h.hooks);
      expect(board(screen({ initialCategory: 'tools' }))).toEqual(['Cordless drill']);
      resetHookSlots(h.hooks);
      expect(board(screen({ initialQuery: 'seat' }))).toEqual(['Car seat']);
    });

    it('a failed read of the listings or of the offers shows the error instead of a board', () => {
      seedBoard();
      h.readErrors = { marketplace_offers: 'offers unavailable' };
      const broken = screen();
      expect(text(nodes(broken).find((node) => node.props.role === 'alert'))).toBe('offers unavailable');
      expect(board(broken)).toEqual([]);
    });
  });

  describe('a listing card', () => {
    it('CONTROL-C3C12F39537B the picture is a link to that listing, named View and its title', () => {
      seedBoard();
      const tree = screen();
      const bike = byName(keyed(tree, 'l-bike'), t('itemAction.view', { name: 'Balance bike' }), 'a');
      const drill = byName(keyed(tree, 'l-drill'), t('itemAction.view', { name: 'Cordless drill' }), 'a');
      expect(bike.props.href).toBe('/marketplace/item/l-bike');
      expect(drill.props.href).toBe('/marketplace/item/l-drill');
    });

    it('CONTROL-4A556F1221BE the title is a link to that listing, beside its price, category, condition, place and owner', () => {
      seedBoard();
      const tree = screen();
      const bike = byName(keyed(tree, 'l-bike'), 'Balance bike', 'a');
      const drill = byName(keyed(tree, 'l-drill'), 'Cordless drill', 'a');
      expect(bike.props.href).toBe('/marketplace/item/l-bike');
      expect(drill.props.href).toBe('/marketplace/item/l-drill');

      const card = text(keyed(tree, 'l-drill'));
      expect(card).toContain('$5/day');
      expect(card).toContain('Tools');
      expect(card).toContain('Good');
      expect(card).toContain('Garage shelf');
      expect(card).toContain('Ben');
      expect(text(keyed(tree, 'l-bike'))).toContain('$45');
      expect(text(keyed(tree, 'l-bike'))).toContain('Ada (you)');
      expect(text(keyed(tree, 'l-books'))).toContain(t('listings.free'));
    });

    it('CONTROL-D0118823ECC5 the owner sees a count of open offers, and the button opens them in the offers dialog', async () => {
      seedBoard();
      db.seed('marketplace_listings', [{ id: 'l-lamp', member_id: 'member-1', title: 'Lamp', kind: 'free', created_at: '2026-09-01T00:00:00Z' }]);
      db.seed('marketplace_offers', [
        OFFER,
        { id: 'o-2', listing_id: 'l-bike', member_id: 'member-3', kind: 'interest', amount_cents: null },
        { id: 'o-old', listing_id: 'l-bike', member_id: 'member-2', kind: 'interest', status: 'declined' },
        { id: 'o-lamp', listing_id: 'l-lamp', member_id: 'member-2', kind: 'claim' },
      ]);
      const tree = screen();
      expect(allByName(keyed(tree, 'l-lamp'), '1 offer', 'button')).toHaveLength(1);
      // Ben's listings are not Ada's to review.
      expect(allByName(keyed(tree, 'l-drill'), /offer/, 'button')).toHaveLength(0);

      await click(byName(keyed(tree, 'l-bike'), '2 offers', 'button'));
      const open = screen();
      expect(dialogTitles(open)).toEqual([t('marketplace.offersOn', { title: 'Balance bike' })]);
      const [dialog] = dialogs(open);
      expect(text(keyed(dialog, 'o-1'))).toContain('Ben · $40');
      expect(text(keyed(dialog, 'o-1'))).toContain('Can collect Friday');
      expect(nodes(dialog).filter((node) => node.type === 'li')).toHaveLength(2);
    });

    it('CONTROL-06B94F173468 the Edit button opens that listing in the edit dialog, and saving writes the changes to that row only', async () => {
      seedBoard();
      db.seed('marketplace_listings', [{ id: 'l-lamp', member_id: 'member-1', title: 'Lamp', kind: 'rent', category: 'furniture', price_cents: 250, rent_period: 'week', condition: 'fair', location: 'Attic', description: 'Brass', created_at: '2026-09-01T00:00:00Z' }]);
      const tree = screen();
      // Ben's listings carry no Edit.
      expect(allByName(keyed(tree, 'l-drill'), t('marketplace.edit'), 'button')).toHaveLength(0);

      await click(byName(keyed(tree, 'l-lamp'), t('marketplace.edit'), 'button'));
      const editing = screen();
      expect(dialogTitles(editing)).toEqual([t('dialogTitle.editListing')]);
      expect(field(editing, t('marketplace.whatIsIt')).props.value).toBe('Lamp');
      expect(field(editing, t('marketplace.type')).props.value).toBe('rent');
      expect(field(editing, t('marketplace.category')).props.value).toBe('furniture');
      expect(field(editing, 'Rate ($)').props.value).toBe('2.5');
      expect(field(editing, 'Per').props.value).toBe('week');
      expect(field(editing, t('marketplace.condition')).props.value).toBe('fair');
      expect(field(editing, t('marketplace.where')).props.value).toBe('Attic');
      expect(field(editing, t('marketplace.details')).props.value).toBe('Brass');

      change(field(editing, t('marketplace.whatIsIt')), 'Brass lamp');
      await submit(form(screen()));

      expect(listingRows()).toHaveLength(5);
      expect(listingRows().find((row) => row.id === 'l-lamp')).toMatchObject({ title: 'Brass lamp', kind: 'rent', price_cents: 250, rent_period: 'week', member_id: 'member-1' });
      expect(listingRows().find((row) => row.id === 'l-bike')).toMatchObject({ title: 'Balance bike' });
      expect(h.toasts.success).toEqual([t('marketplaceModule.listingUpdated')]);
      expect(dialogs(screen())).toHaveLength(0);
    });

    it('an edit the database matched no row for is reported as not saved, and the dialog stays open', async () => {
      seedBoard();
      await click(byName(keyed(screen(), 'l-bike'), t('marketplace.edit'), 'button'));
      change(field(screen(), t('marketplace.whatIsIt')), 'Racing bike');
      db.replace('marketplace_listings', []);
      await submit(form(screen()));
      expect(h.toasts.error).toEqual([t('errors.thatChangeWasNotSaved')]);
      expect(h.toasts.success).toEqual([]);
      expect(dialogTitles(screen())).toEqual([t('dialogTitle.editListing')]);
    });

    it('CONTROL-9C1F93313645 the Withdraw button withdraws that listing, reports a refusal, and is not offered on an auction holding bids', async () => {
      seedBoard();
      db.seed('marketplace_listings', [{ id: 'l-vase', member_id: 'member-1', title: 'Vase', kind: 'sell', sale_format: 'auction', bid_count: 2, created_at: '2026-09-01T00:00:00Z' }]);
      const tree = screen();
      expect(allByName(keyed(tree, 'l-drill'), t('marketplace.withdraw'), 'button')).toHaveLength(0);
      expect(buttonTexts(keyed(tree, 'l-vase'))).toEqual([t('marketplace.edit')]);

      rpcError = { marketplace_set_listing_status: 'Cannot move listing from claimed to withdrawn' };
      await click(byName(keyed(tree, 'l-bike'), t('marketplace.withdraw'), 'button'));
      expect(h.toasts.error).toEqual([describeDbError({ code: 'P0001', message: 'Cannot move listing from claimed to withdrawn' })]);
      expect(h.toasts.success).toEqual([]);
      expect(listingRows().find((row) => row.id === 'l-bike')).toMatchObject({ status: 'available' });

      rpcError = {};
      await click(byName(keyed(screen(), 'l-bike'), t('marketplace.withdraw'), 'button'));
      expect(rpcCalls[1]).toEqual({ name: 'marketplace_set_listing_status', args: { p_listing: 'l-bike', p_status: 'withdrawn' } });
      expect(listingRows().find((row) => row.id === 'l-bike')).toMatchObject({ status: 'withdrawn' });
      expect(listingRows().find((row) => row.id === 'l-vase')).toMatchObject({ status: 'available' });
      expect(h.toasts.success).toEqual([t('marketplaceModule.listingWithdrawn')]);
    });

    it('CONTROL-6D46156D5DB4 the Remove button deletes that listing and its photo after a confirm, and leaves both on a decline', async () => {
      const photo = `${USER}/bike.png`;
      db.seed('marketplace_listings', [{ ...BIKE, photo_url: `${ORIGIN}/storage/v1/object/public/${BUCKET}/${photo}` }, DRILL]);
      h.storage.objects.set(BUCKET, new Set([photo]));
      const tree = screen();
      expect(allByName(keyed(tree, 'l-drill'), t('marketplace.remove'), 'button')).toHaveLength(0);

      h.confirmAnswer = false;
      await click(byName(keyed(tree, 'l-bike'), t('marketplace.remove'), 'button'));
      expect(listingRows()).toHaveLength(2);
      expect(stored()).toEqual([photo]);
      expect(h.toasts).toEqual({ success: [], error: [] });

      h.confirmAnswer = true;
      await click(byName(keyed(screen(), 'l-bike'), t('marketplace.remove'), 'button'));
      expect(listingRows().map((row) => row.id)).toEqual(['l-drill']);
      expect(stored()).toEqual([]);
      expect(h.toasts.success).toEqual([t('marketplaceModule.removed')]);
    });

    it('a Remove the database fails, refuses, or turns into a withdrawal says which, and keeps the photo', async () => {
      const photo = `${USER}/bike.png`;
      const lampPhoto = `${USER}/lamp.png`;
      db.seed('marketplace_listings', [
        { ...BIKE, photo_url: `${ORIGIN}/storage/v1/object/public/${BUCKET}/${photo}` },
        { id: 'l-lamp', member_id: 'member-1', title: 'Lamp', kind: 'free', photo_url: `${ORIGIN}/storage/v1/object/public/${BUCKET}/${lampPhoto}`, created_at: '2026-09-01T00:00:00Z' },
      ]);
      h.storage.objects.set(BUCKET, new Set([photo, lampPhoto]));
      const remove = (id = 'l-bike') => click(byName(keyed(screen(), id), t('marketplace.remove'), 'button'));

      faultOn = (table, calls) => (wrote('marketplace_listings', 'delete')(table, calls) ? fail : null);
      await remove();
      expect(h.toasts.error).toEqual([failed]);

      // Other families hold records of it (0505): it is withdrawn, not deleted.
      faultOn = (table, calls) => (wrote('marketplace_listings', 'delete')(table, calls)
        ? { code: '42501', message: 'This listing has records held by others; it is withdrawn, not removed' } : null);
      await remove();
      expect(rpcCalls).toEqual([{ name: 'marketplace_set_listing_status', args: { p_listing: 'l-bike', p_status: 'withdrawn' } }]);
      expect(h.toasts.success).toEqual([t('marketplaceModule.keptAndWithdrawn')]);
      expect(listingRows()).toHaveLength(2);
      expect(listingRows().find((row) => row.id === 'l-bike')).toMatchObject({ status: 'withdrawn' });
      expect(stored()).toEqual([photo, lampPhoto]);

      // RLS filters the delete to zero rows: not "Removed".
      faultOn = null;
      listingRows().find((row) => row.id === 'l-lamp')!.family_id = 'another-family';
      await remove('l-lamp');
      expect(h.toasts.error).toEqual([failed, t('errors.thatChangeWasNotSaved')]);
      expect(h.toasts.success).toHaveLength(1);
      expect(listingRows()).toHaveLength(2);
      expect(stored()).toEqual([photo, lampPhoto]);
    });

    it('CONTROL-1C82E3ECFE01 the reach-out button sends interest at the price shown for a sale or rental and a claim for the rest, once', async () => {
      seedBoard();
      const tree = screen();
      // Named for what it does on each kind; the owner's own listing has none.
      expect(buttonTexts(keyed(tree, 'l-drill'))).toEqual(["I'm interested"]);
      expect(buttonTexts(keyed(tree, 'l-books'))).toEqual(['Claim it']);
      expect(buttonTexts(keyed(tree, 'l-seat'))).toEqual(['I have this']);
      expect(buttonTexts(keyed(tree, 'l-bike'))).not.toContain("I'm interested");

      // While the offer is being sent the button is busy and cannot be pressed again.
      let sending: Node | undefined;
      faultOn = (table, calls) => {
        if (wrote('marketplace_offers', 'insert')(table, calls)) [sending] = nodes(keyed(screen(), 'l-drill')).filter((node) => node.type === 'button');
        return null;
      };
      await click(byName(keyed(tree, 'l-drill'), "I'm interested", 'button'));
      expect(sending!.props).toMatchObject({ disabled: true, 'aria-busy': true });
      expect(text(sending).trim()).toBe('Sending…');
      expect(offerRows()).toHaveLength(1);
      expect(offerRows()[0]).toMatchObject({ family_id: FAMILY, listing_id: 'l-drill', member_id: 'member-1', kind: 'interest', amount_cents: 500, created_by: USER });
      expect(h.toasts.success).toEqual(['Interest sent to the owner']);
      expect(byName(keyed(screen(), 'l-books'), 'Claim it', 'button').props).toMatchObject({ disabled: false, 'aria-busy': false });

      faultOn = null;
      await click(byName(keyed(screen(), 'l-books'), 'Claim it', 'button'));
      expect(offerRows()[1]).toMatchObject({ listing_id: 'l-books', member_id: 'member-1', kind: 'claim', amount_cents: null });
      await click(byName(keyed(screen(), 'l-seat'), 'I have this', 'button'));
      expect(offerRows()[2]).toMatchObject({ listing_id: 'l-seat', kind: 'claim', amount_cents: null });
      expect(h.toasts.success).toEqual(['Interest sent to the owner', 'You claimed this — the owner will confirm', 'You claimed this — the owner will confirm']);
    });

    it('a reach-out the database already holds or refuses is reported, and a guest or the claimed listing offers none', async () => {
      db.seed('marketplace_listings', [DRILL, { ...BOOKS, status: 'claimed', claimed_by: 'member-3' }]);
      const tree = screen();
      expect(buttonTexts(keyed(tree, 'l-books'))).toEqual([]);
      expect(text(keyed(tree, 'l-books'))).toContain('claimed');

      faultOn = (table, calls) => (wrote('marketplace_offers', 'insert')(table, calls) ? { code: '23505', message: 'duplicate key' } : null);
      await click(byName(keyed(tree, 'l-drill'), "I'm interested", 'button'));
      expect(h.toasts).toEqual({ success: [t('marketplaceModule.youAlreadyReachedOutAbout')], error: [] });

      faultOn = (table, calls) => (wrote('marketplace_offers', 'insert')(table, calls) ? fail : null);
      await click(byName(keyed(screen(), 'l-drill'), "I'm interested", 'button'));
      expect(h.toasts.error).toEqual([failed]);
      expect(offerRows()).toEqual([]);
      // The failure leaves the button ready for another try.
      expect(byName(keyed(screen(), 'l-drill'), "I'm interested", 'button').props.disabled).toBe(false);

      resetHookSlots(h.hooks);
      Object.assign(h.app, { role: 'guest' });
      expect(buttonTexts(keyed(screen(), 'l-drill'))).toEqual([]);
    });

    it('a listing the viewer already reached out about says so in place of the button', () => {
      db.seed('marketplace_listings', [DRILL, BOOKS]);
      db.seed('marketplace_offers', [
        { id: 'o-a', listing_id: 'l-drill', member_id: 'member-1', kind: 'interest' },
        { id: 'o-b', listing_id: 'l-books', member_id: 'member-1', kind: 'claim' },
      ]);
      const tree = screen();
      expect(buttonTexts(keyed(tree, 'l-drill'))).toEqual([]);
      expect(text(keyed(tree, 'l-drill'))).toContain('Interest sent');
      expect(text(keyed(tree, 'l-books'))).toContain('Claim sent');
    });
  });

  describe('the post and edit dialog', () => {
    it('CONTROL-0B372D4661A6 closing the dialog takes it off the screen, posts nothing, and deletes a photo uploaded for the abandoned listing', async () => {
      const open = await postDialog();
      const [dialog] = dialogs(open);
      const file = nodes(dialog).find((node) => node.type === 'input' && node.props.type === 'file')!;
      (file.props.onChange as (event: unknown) => void)({ target: { files: [{ name: 'Scooter.PNG', type: 'image/png', size: 2048 }] }, currentTarget: { value: 'x' } });
      await settle();
      expect(stored()).toHaveLength(1);

      const [withPhoto] = dialogs(screen());
      (withPhoto.props.onClose as () => void)();
      await settle();

      expect(dialogs(screen())).toHaveLength(0);
      expect(stored()).toEqual([]);
      expect(listingRows()).toEqual([]);
      expect(h.toasts).toEqual({ success: [], error: [] });
    });

    it('the dialog opens by itself on the kind the page asked to post, but not for a guest', () => {
      const open = screen({ autoOpenPost: 'wanted' });
      expect(dialogTitles(open)).toEqual([t('dialogTitle.postAListing')]);
      expect(field(open, t('marketplace.type')).props.value).toBe('wanted');

      resetHookSlots(h.hooks);
      Object.assign(h.app, { role: 'guest' });
      expect(dialogs(screen({ autoOpenPost: 'wanted' }))).toHaveLength(0);
    });

    it('CONTROL-6B1E8FF8AB08 submitting the form posts the listing for the member and family, and a blank title is refused before any write', async () => {
      await click(byName(screen(), t('marketplace.postAListing'), 'button'));
      change(field(screen(), t('marketplace.whatIsIt')), '   ');
      await submit(form(screen()));
      expect(h.toasts.error).toEqual([t('marketplaceModule.giveYourListingATitle')]);
      expect(listingRows()).toEqual([]);
      expect(dialogTitles(screen())).toEqual([t('dialogTitle.postAListing')]);

      change(field(screen(), t('marketplace.whatIsIt')), '  Scooter  ');
      await submit(form(screen()));
      expect(listingRows()).toHaveLength(1);
      expect(listingRows()[0]).toMatchObject({
        title: 'Scooter', family_id: FAMILY, member_id: 'member-1', created_by: USER, kind: 'sell', category: 'other',
        condition: null, price_cents: 0, rent_period: null, location: null, photo_url: null, description: null,
      });
      expect(h.toasts.success).toEqual([t('marketplaceModule.postedToTheFamilyMarketplace')]);
      expect(dialogs(screen())).toHaveLength(0);
    });

    it('CONTROL-F04E3A3A3EC2 the What is it? box is the listing title that is saved', async () => {
      await click(byName(screen(), t('marketplace.postAListing'), 'button'));
      const open = screen();
      const title = field(open, t('marketplace.whatIsIt'));
      expect(title.type).toBe('input');
      expect(inForm(open, title)).toBe(true);
      expect(title.props.placeholder).toBe(t('marketplaceModule.eGKidsBalanceBike'));

      change(title, 'Wooden train set');
      const typed = screen();
      expect(field(typed, t('marketplace.whatIsIt')).props.value).toBe('Wooden train set');
      await submit(form(typed));
      expect(listingRows().map((row) => row.title)).toEqual(['Wooden train set']);
    });

    it('CONTROL-D807FA003C55 the Type select offers the seven kinds and saves the one picked', async () => {
      const open = await postDialog();
      const kind = field(open, t('marketplace.type'));
      expect(kind.type).toBe('select');
      expect(inForm(open, kind)).toBe(true);
      expect(options(kind)).toEqual(['sell', 'rent', 'borrow', 'free', 'wanted', 'swap', 'donate']);

      change(kind, 'swap');
      const picked = screen();
      expect(field(picked, t('marketplace.type')).props.value).toBe('swap');
      await submit(form(picked));
      expect(posted()).toMatchObject({ kind: 'swap', price_cents: 0, rent_period: null });
    });

    it('CONTROL-11E11A2F3D6B the Category select offers the ten categories and saves the one picked', async () => {
      const open = await postDialog();
      const category = field(open, t('marketplace.category'));
      expect(category.type).toBe('select');
      expect(inForm(open, category)).toBe(true);
      expect(options(category)).toEqual(['toys', 'clothing', 'books', 'electronics', 'furniture', 'sports', 'tools', 'baby', 'games', 'other']);

      change(category, 'sports');
      const picked = screen();
      expect(field(picked, t('marketplace.category')).props.value).toBe('sports');
      await submit(form(picked));
      expect(posted()).toMatchObject({ category: 'sports' });
    });

    it('CONTROL-A007E503EA8F the Price box saves dollars as cents, is the Rate for a rental, and is not asked for a kind with no price', async () => {
      const open = await postDialog();
      const price = field(open, 'Price ($)');
      expect(price.props).toMatchObject({ type: 'number', min: 0, step: '0.01', value: '' });
      expect(inForm(open, price)).toBe(true);

      change(price, '12.5');
      change(field(open, t('marketplace.type')), 'rent');
      const renting = screen();
      expect(field(renting, 'Rate ($)').props.value).toBe('12.5');
      expect(nodes(renting).filter((node) => node.type === 'label').map((node) => (node.props.children as ReactNode[])[0])).not.toContain('Price ($)');

      // A kind with no price hides the box, and a price typed earlier is not saved with it.
      change(field(renting, t('marketplace.type')), 'free');
      const free = screen();
      expect(nodes(free).filter((node) => node.type === 'label').map((node) => (node.props.children as ReactNode[])[0]))
        .toEqual([t('marketplace.whatIsIt'), t('marketplace.type'), t('marketplace.category'), t('marketplace.condition'), t('marketplace.where'), t('marketplace.photo'), t('marketplace.details')]);
      change(field(free, t('marketplace.type')), 'sell');
      await submit(form(screen()));
      expect(posted()).toMatchObject({ kind: 'sell', price_cents: 1250 });

      await click(byName(screen(), t('marketplace.postAListing'), 'button'));
      change(field(screen(), t('marketplace.whatIsIt')), 'Free thing');
      change(field(screen(), 'Price ($)'), '9');
      change(field(screen(), t('marketplace.type')), 'free');
      await submit(form(screen()));
      expect(posted('Free thing')).toMatchObject({ kind: 'free', price_cents: 0 });
    });

    it('CONTROL-9A88358A58BF the Per select appears for a rental, offers the four periods and saves the one picked', async () => {
      const open = await postDialog();
      expect(nodes(open).filter((node) => node.type === 'label').map((node) => (node.props.children as ReactNode[])[0])).not.toContain('Per');
      change(field(open, t('marketplace.type')), 'rent');
      const renting = screen();
      const per = field(renting, 'Per');
      expect(per.type).toBe('select');
      expect(inForm(renting, per)).toBe(true);
      expect(per.props.value).toBe('day');
      expect(options(per)).toEqual(['hour', 'day', 'week', 'month']);

      change(per, 'month');
      change(field(renting, 'Rate ($)'), '30');
      const picked = screen();
      expect(field(picked, 'Per').props.value).toBe('month');
      await submit(form(picked));
      expect(posted()).toMatchObject({ kind: 'rent', rent_period: 'month', price_cents: 3000 });
    });

    it('CONTROL-7EA4BFB3E8CF the Condition select starts unset, offers the five conditions and saves the one picked', async () => {
      const open = await postDialog();
      const condition = field(open, t('marketplace.condition'));
      expect(condition.type).toBe('select');
      expect(inForm(open, condition)).toBe(true);
      expect(condition.props.value).toBe('');
      expect(options(condition)).toEqual(['', 'new', 'like_new', 'good', 'fair', 'worn']);

      change(condition, 'like_new');
      const picked = screen();
      expect(field(picked, t('marketplace.condition')).props.value).toBe('like_new');
      await submit(form(picked));
      expect(posted()).toMatchObject({ condition: 'like_new' });
    });

    it('CONTROL-D013FE8AAB37 the Where box saves where the item is', async () => {
      const open = await postDialog();
      const where = field(open, t('marketplace.where'));
      expect(where.type).toBe('input');
      expect(inForm(open, where)).toBe(true);
      expect(where.props.placeholder).toBe(t('marketplace.eGGarageShelf'));

      change(where, ' Hall cupboard ');
      const typed = screen();
      expect(field(typed, t('marketplace.where')).props.value).toBe(' Hall cupboard ');
      await submit(form(typed));
      expect(posted()).toMatchObject({ location: 'Hall cupboard' });
    });

    it('CONTROL-D4E084523A55 the Details box saves the description', async () => {
      const open = await postDialog();
      const details = field(open, t('marketplace.details'));
      expect(details.type).toBe('textarea');
      expect(inForm(open, details)).toBe(true);

      change(details, 'Outgrown, a few scratches');
      const typed = screen();
      expect(field(typed, t('marketplace.details')).props.value).toBe('Outgrown, a few scratches');
      await submit(form(typed));
      expect(posted()).toMatchObject({ description: 'Outgrown, a few scratches' });
    });

    it('CONTROL-FAE9082981B9 the Photo control uploads a picked image, shows it, and the listing is saved with its address', async () => {
      const open = await postDialog();
      const [dialog] = dialogs(open);
      expect(allByName(dialog, new RegExp(t('photoUpload.addAPhoto')), 'button')).toHaveLength(1);
      const file = nodes(dialog).find((node) => node.type === 'input' && node.props.type === 'file')!;
      expect(inForm(open, file)).toBe(true);

      // Not an image: refused, nothing stored.
      const pick = (picked: { name: string; type: string; size: number }) =>
        (file.props.onChange as (event: unknown) => void)({ target: { files: [picked] }, currentTarget: { value: 'x' } });
      pick({ name: 'notes.pdf', type: 'application/pdf', size: 10 });
      await settle();
      expect(h.toasts.error).toEqual([t('photoUpload.pleaseChooseAJpegPng')]);
      expect(stored()).toEqual([]);

      pick({ name: 'Scooter.PNG', type: 'image/png', size: 2048 });
      await settle();
      const [path] = stored();
      expect(path).toMatch(new RegExp(`^${USER}/.+\\.png$`));
      const url = `${ORIGIN}/storage/v1/object/public/${BUCKET}/${path}`;
      const shown = screen();
      expect(nodes(shown).find((node) => node.type === 'img' && node.props.alt === t('photoUpload.listingPhoto'))!.props.src).toBe(url);

      await submit(form(shown));
      expect(posted()).toMatchObject({ photo_url: url });
      // Saved: the object now belongs to the listing and is kept.
      expect(stored()).toEqual([path]);
    });

    it('the Photo control also takes a pasted link, and its Remove clears the photo again', async () => {
      const open = await postDialog();
      await click(byName(open, t('photoUpload.orPasteALink'), 'button'));
      const paste = nodes(screen()).find((node) => node.type === 'input' && node.props.type === 'url')!;
      expect(paste.props.placeholder).toBe(t('photoUpload.orPasteAnImageUrlHttps'));
      change(paste, 'https://images.example/scooter.jpg');
      const shown = screen();
      expect(nodes(shown).find((node) => node.type === 'img')!.props.src).toBe('https://images.example/scooter.jpg');

      await click(byName(shown, t('photoUpload.remove'), 'button'));
      const cleared = screen();
      expect(nodes(cleared).filter((node) => node.type === 'img')).toHaveLength(0);
      change(nodes(cleared).find((node) => node.type === 'input' && node.props.type === 'url')!, 'https://images.example/other.jpg');
      await submit(form(screen()));
      expect(posted()).toMatchObject({ photo_url: 'https://images.example/other.jpg' });
    });

    it('CONTROL-E1E9AA6AFF03 the Cancel button closes the dialog without posting and is not a submit', async () => {
      const open = await postDialog();
      const cancel = byName(form(open), t('marketplace.cancel'), 'button');
      expect(cancel.props.type).toBe('button');

      await click(cancel);
      expect(dialogs(screen())).toHaveLength(0);
      expect(listingRows()).toEqual([]);
      expect(h.toasts).toEqual({ success: [], error: [] });

      // A fresh post starts blank: the abandoned title is gone.
      await click(byName(screen(), t('marketplace.postAListing'), 'button'));
      expect(field(screen(), t('marketplace.whatIsIt')).props.value).toBe('');
    });

    it('CONTROL-2E6ED3C3618A the submit button is the form’s submit, reads Post it or Save changes, is held while saving, and a failed save keeps the dialog', async () => {
      db.seed('marketplace_listings', [BIKE]);
      const submitButton = (tree: ReactNode) => nodes(form(tree).props.children as ReactNode).filter((node) => node.type === 'button' && node.props.type === 'submit');

      await click(byName(keyed(screen(), 'l-bike'), t('marketplace.edit'), 'button'));
      expect(submitButton(screen()).map((node) => text(node))).toEqual(['Save changes']);
      await click(byName(form(screen()), t('marketplace.cancel'), 'button'));

      const open = await postDialog();
      const [button] = submitButton(open);
      expect(submitButton(open)).toHaveLength(1);
      expect(text(button)).toBe('Post it');
      expect(button.props.disabled).toBe(false);

      let saving: Node[] = [];
      faultOn = (table, calls) => {
        if (!wrote('marketplace_listings', 'insert')(table, calls)) return null;
        saving = submitButton(screen());
        return fail;
      };
      await submit(form(open));
      expect(saving.map((node) => [text(node), node.props.disabled])).toEqual([['Saving…', true]]);
      expect(h.toasts.error).toEqual([failed]);
      expect(h.toasts.success).toEqual([]);
      expect(listingRows()).toHaveLength(1);
      const after = screen();
      expect(dialogTitles(after)).toEqual([t('dialogTitle.postAListing')]);
      expect(submitButton(after).map((node) => [text(node), node.props.disabled])).toEqual([['Post it', false]]);

      faultOn = null;
      await submit(form(after));
      expect(listingRows().map((row) => row.title)).toEqual(['Balance bike', 'Scooter']);
    });
  });

  describe('the offers dialog', () => {
    async function offersDialog(): Promise<Node> {
      db.seed('marketplace_listings', [BIKE]);
      db.seed('marketplace_offers', [OFFER, { id: 'o-2', listing_id: 'l-bike', member_id: 'member-3', kind: 'interest', created_at: '2026-10-06T00:00:00Z' }]);
      await click(byName(keyed(screen(), 'l-bike'), '2 offers', 'button'));
      const [dialog] = dialogs(screen());
      return dialog;
    }

    it('CONTROL-D1B9E97A1461 closing the offers dialog takes it off the screen and decides nothing', async () => {
      const dialog = await offersDialog();
      expect(dialog.props['aria-label']).toBe(t('marketplace.offersOn', { title: 'Balance bike' }));
      // An offer from someone no longer in the family still has a name to read.
      expect(text(keyed(dialog, 'o-2'))).toContain('Someone');

      (dialog.props.onClose as () => void)();
      expect(dialogs(screen())).toHaveLength(0);
      expect(rpcCalls).toEqual([]);
      expect(offerRows().map((row) => row.status)).toEqual(['open', 'open']);
    });

    it('CONTROL-B9158280D96D Accept hands the listing to that offer’s member, holds both decisions while it runs, and closes the dialog', async () => {
      const dialog = await offersDialog();
      let held: unknown[] = [];
      duringRpc = () => { held = nodes(dialogs(screen())[0]).filter((node) => node.type === 'button').map((node) => node.props.disabled); };

      await click(byName(keyed(dialog, 'o-1'), t('marketplace.accept'), 'button'));

      expect(rpcCalls).toEqual([{ name: 'marketplace_accept_offer', args: { p_offer: 'o-1' } }]);
      expect(held).toEqual([true, true, true, true]);
      expect(offerRows().map((row) => [row.id, row.status])).toEqual([['o-1', 'accepted'], ['o-2', 'declined']]);
      expect(listingRows()[0]).toMatchObject({ status: 'claimed', claimed_by: 'member-2' });
      expect(h.toasts.success).toEqual([t('marketplace.handedOffTo', { name: 'Ben' })]);
      expect(dialogs(screen())).toHaveLength(0);
    });

    it('an Accept the database refuses is reported, keeps the dialog open and leaves the offers to decide', async () => {
      const dialog = await offersDialog();
      rpcError = { marketplace_accept_offer: 'Listing is no longer available' };
      await click(byName(keyed(dialog, 'o-1'), t('marketplace.accept'), 'button'));
      expect(h.toasts).toEqual({ success: [], error: [describeDbError({ code: 'P0001', message: 'Listing is no longer available' })] });
      const [still] = dialogs(screen());
      expect(byName(keyed(still, 'o-1'), t('marketplace.accept'), 'button').props.disabled).toBe(false);
      expect(offerRows().map((row) => row.status)).toEqual(['open', 'open']);
    });

    it('CONTROL-5426F2E46F41 Decline declines that offer only, holds both decisions while it runs, and reports a refusal', async () => {
      const dialog = await offersDialog();
      const decline = byName(keyed(dialog, 'o-2'), t('marketplace.decline'), 'button');
      expect(text(decline).trim()).toBe('');

      rpcError = { marketplace_decline_offer: 'Offer is not open' };
      await click(decline);
      expect(h.toasts).toEqual({ success: [], error: [describeDbError({ code: 'P0001', message: 'Offer is not open' })] });
      expect(offerRows().map((row) => row.status)).toEqual(['open', 'open']);

      rpcError = {};
      let held: unknown[] = [];
      duringRpc = () => { held = nodes(dialogs(screen())[0]).filter((node) => node.type === 'button').map((node) => node.props.disabled); };
      await click(byName(keyed(dialogs(screen())[0], 'o-2'), t('marketplace.decline'), 'button'));

      expect(rpcCalls[1]).toEqual({ name: 'marketplace_decline_offer', args: { p_offer: 'o-2' } });
      expect(held).toEqual([true, true, true, true]);
      expect(offerRows().map((row) => [row.id, row.status])).toEqual([['o-1', 'open'], ['o-2', 'declined']]);
      expect(listingRows()[0]).toMatchObject({ status: 'available' });
      expect(h.toasts.success).toEqual([t('marketplaceModule.offerDeclined')]);
      expect(nodes(dialogs(screen())[0]).filter((node) => node.type === 'button').map((node) => node.props.disabled)).toContain(false);
    });
  });

  // marketplace_listings and marketplace_offers are not in the realtime
  // publication, so nothing re-reads the board for it: the screen shows a write
  // only if the handler that made it reads the lists back.
  describe('the board shows each write without a reload', () => {
    it('a posted listing is on the board when the toast says it was posted', async () => {
      seedBoard();
      await submit(form(await postDialog('Scooter')));
      expect(h.toasts.success).toEqual([t('marketplaceModule.postedToTheFamilyMarketplace')]);
      const tree = screen();
      expect(board(tree)).toEqual(['Scooter', 'Balance bike', 'Cordless drill', 'Picture books', 'Car seat']);
      expect(has(tree, '5 available · 5 shown')).toBe(true);
      expect(text(keyed(tree, String(posted()!.id)))).toContain('Ada (you)');
    });

    it('an edited listing shows its new title and price', async () => {
      seedBoard();
      await click(byName(keyed(screen(), 'l-bike'), t('marketplace.edit'), 'button'));
      change(field(screen(), t('marketplace.whatIsIt')), 'Racing bike');
      change(field(screen(), 'Price ($)'), '60');
      await submit(form(screen()));
      expect(h.toasts.success).toEqual([t('marketplaceModule.listingUpdated')]);
      const tree = screen();
      expect(board(tree)).toEqual(['Racing bike', 'Cordless drill', 'Picture books', 'Car seat']);
      expect(text(keyed(tree, 'l-bike'))).toContain('$60');
    });

    it('a removed listing leaves the board, and so does one that was withdrawn instead', async () => {
      seedBoard();
      db.seed('marketplace_listings', [{ id: 'l-lamp', member_id: 'member-1', title: 'Lamp', kind: 'free', created_at: '2026-09-01T00:00:00Z' }]);
      await click(byName(keyed(screen(), 'l-bike'), t('marketplace.remove'), 'button'));
      expect(h.toasts.success).toEqual([t('marketplaceModule.removed')]);
      expect(board(screen())).toEqual(['Cordless drill', 'Picture books', 'Car seat', 'Lamp']);

      faultOn = (table, calls) => (wrote('marketplace_listings', 'delete')(table, calls)
        ? { code: '42501', message: 'This listing has records held by others; it is withdrawn, not removed' } : null);
      await click(byName(keyed(screen(), 'l-lamp'), t('marketplace.remove'), 'button'));
      expect(h.toasts.success).toEqual([t('marketplaceModule.removed'), t('marketplaceModule.keptAndWithdrawn')]);
      expect(board(screen())).toEqual(['Cordless drill', 'Picture books', 'Car seat']);
    });

    it('a withdrawn listing leaves the board', async () => {
      seedBoard();
      await click(byName(keyed(screen(), 'l-bike'), t('marketplace.withdraw'), 'button'));
      expect(h.toasts.success).toEqual([t('marketplaceModule.listingWithdrawn')]);
      const tree = screen();
      expect(board(tree)).toEqual(['Cordless drill', 'Picture books', 'Car seat']);
      expect(has(tree, '3 available · 3 shown')).toBe(true);
    });

    it('a listing the viewer just reached out about says so and no longer offers the button', async () => {
      seedBoard();
      await click(byName(keyed(screen(), 'l-drill'), "I'm interested", 'button'));
      await click(byName(keyed(screen(), 'l-books'), 'Claim it', 'button'));
      const tree = screen();
      expect(buttonTexts(keyed(tree, 'l-drill'))).toEqual([]);
      expect(text(keyed(tree, 'l-drill'))).toContain('Interest sent');
      expect(buttonTexts(keyed(tree, 'l-books'))).toEqual([]);
      expect(text(keyed(tree, 'l-books'))).toContain('Claim sent');
      // The one not reached out about still offers it.
      expect(buttonTexts(keyed(tree, 'l-seat'))).toEqual(['I have this']);
      expect(offerRows()).toHaveLength(2);
    });

    it('an accepted offer shows the listing as claimed by that member, with no offers left to review', async () => {
      db.seed('marketplace_listings', [BIKE]);
      db.seed('marketplace_offers', [OFFER, { id: 'o-2', listing_id: 'l-bike', member_id: 'member-3', kind: 'interest' }]);
      await click(byName(keyed(screen(), 'l-bike'), '2 offers', 'button'));
      await click(byName(keyed(dialogs(screen())[0], 'o-1'), t('marketplace.accept'), 'button'));
      const tree = screen();
      expect(text(keyed(tree, 'l-bike'))).toContain(`${t('marketplace.claimedBy')} Ben`);
      expect(allByName(keyed(tree, 'l-bike'), /offer/, 'button')).toHaveLength(0);
      expect(has(tree, '0 available · 1 shown')).toBe(true);
    });

    it('a declined offer leaves the dialog and the count on the card, down to no open offers', async () => {
      db.seed('marketplace_listings', [BIKE]);
      db.seed('marketplace_offers', [OFFER, { id: 'o-2', listing_id: 'l-bike', member_id: 'member-3', kind: 'interest' }]);
      await click(byName(keyed(screen(), 'l-bike'), '2 offers', 'button'));
      await click(byName(keyed(dialogs(screen())[0], 'o-2'), t('marketplace.decline'), 'button'));

      const one = screen();
      const [dialog] = dialogs(one);
      expect(nodes(dialog).filter((node) => node.type === 'li').map((node) => node.key)).toEqual(['o-1']);
      expect(allByName(keyed(one, 'l-bike'), '1 offer', 'button')).toHaveLength(1);

      await click(byName(keyed(dialog, 'o-1'), t('marketplace.decline'), 'button'));
      const none = screen();
      expect(text(dialogs(none)[0])).toBe(t('marketplace.noOpenOffersRightNow'));
      expect(allByName(keyed(none, 'l-bike'), /offer/, 'button')).toHaveLength(0);
      expect(h.toasts.success).toEqual([t('marketplaceModule.offerDeclined'), t('marketplaceModule.offerDeclined')]);
    });
  });
});
