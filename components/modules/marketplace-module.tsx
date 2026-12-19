'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Store, Plus, Search, Tag, Clock, HandHeart, Check, X, Pencil, Trash2,
  ShoppingBag, Package, Gift, HelpCircle, MapPin, Inbox, Repeat,
} from 'lucide-react';
import { useApp } from '@/components/app/app-context';
import { useRealtimeQuery } from '@/lib/hooks/use-realtime-query';
import { createClient } from '@/lib/supabase/client';
import { describeDbError, wroteNoRows } from '@/lib/supabase/errors';
import { useToast } from '@/components/ui/toast';
import { Modal } from '@/components/ui/modal';
import { Input, Textarea, Field, Select } from '@/components/ui/input';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { SkeletonList, ErrorState, EmptyState } from '@/components/ui/states';
import { PageHeader } from '@/components/app/page-header';
import { ListingImage } from '@/components/marketplace/listing-image';
import { cn } from '@/lib/utils/cn';
import { PhotoUpload } from '@/components/marketplace/photo-upload';
import { removeMarketplacePhotoPath, removeMarketplacePhotoUrl } from '@/lib/storage/marketplace-photos';
import {
  KIND_LABELS, KIND_ORDER, CATEGORY_LABELS, CONDITION_LABELS, RENT_PERIOD_LABELS,
  kindHasPrice, priceLabel, dollarsToCents, filterListings, availableCount,
  canOffer, isOwner, openOffersFor, offerAmountLabel,
  type ListingKind, type ListingCategory, type ListingCondition, type RentPeriod, type ListingLike,
} from '@/lib/marketplace/listings';
import type { Tables } from '@/lib/database.types';
import { useLocale, useTranslations } from '@/components/i18n/locale-provider';
import { useConfirm } from '@/components/ui/confirm';
import { RESERVE_VIEW_COLUMNS, readWithReserveView } from '@/lib/marketplace/reserve-view';
import { removeListing } from '@/lib/marketplace/remove-listing';

// SEC-016: `reserve_cents` and `highest_max_cents` are not client-selectable
// (0452), so this module names its columns — a `*` read now fails with 42501.
type Listing = Omit<Tables<'marketplace_listings'>, 'reserve_cents' | 'highest_max_cents'>;
// A literal, not a joined array: supabase-js types the result by parsing this
// string, and a computed one reads as GenericStringError.
const LISTING_COLUMNS = `id, family_id, member_id, title, description, kind, category, condition, price_cents, rent_period, photo_url, location, status, claimed_by, claimed_at, created_by, created_at, updated_at, sale_format, auction_starts_at, auction_ends_at, starting_bid_cents, buy_now_cents, current_bid_cents, bid_count, highest_bidder_member_id, highest_bidder_family_id, anti_snipe_minutes, auction_closed_at, ${RESERVE_VIEW_COLUMNS}`;

type Offer = Tables<'marketplace_offers'>;

const KIND_ICON: Record<ListingKind, typeof Store> = {
  sell: ShoppingBag, rent: Clock, borrow: Package, free: Gift, wanted: HelpCircle,
  swap: Repeat, donate: HandHeart,
};
const KIND_STYLE: Record<ListingKind, string> = {
  sell: 'text-emerald-300 bg-emerald-500/10 border-emerald-500/30',
  rent: 'text-blue-300 bg-blue-500/10 border-blue-500/30',
  borrow: 'text-violet-300 bg-violet-500/10 border-violet-500/30',
  free: 'text-amber-300 bg-amber-500/10 border-amber-500/30',
  wanted: 'text-rose-300 bg-rose-500/10 border-rose-500/30',
  swap: 'text-teal-300 bg-teal-500/10 border-teal-500/30',
  donate: 'text-pink-300 bg-pink-500/10 border-pink-500/30',
};

const blank = {
  id: '', title: '', description: '', kind: 'sell' as ListingKind,
  category: 'other' as ListingCategory, condition: '' as '' | ListingCondition,
  price: '', rent_period: 'day' as RentPeriod, location: '', photo_url: '',
};

export function MarketplaceModule({
  initialKind = 'all',
  initialCategory = 'all',
  initialQuery = '',
  autoOpenPost = null,
}: {
  initialKind?: ListingKind | 'all';
  initialCategory?: ListingCategory | 'all';
  initialQuery?: string;
  autoOpenPost?: ListingKind | null;
}) {
  const t = useTranslations();
  // Price chips are in the READER's notation — priceLabel requires their locale.
  const locale = useLocale();
  const askConfirm = useConfirm();
  const { familyId, userId, members, selfMember, role } = useApp();
  const { success, error: toastError } = useToast();
  const selfId = selfMember?.id ?? null;
  // A guest views the board (lib/constants/roles.ts): posting, editing and
  // reaching out about a listing act in the family's name, so they are not offered.
  const canPost = role !== 'guest';

  const [kindFilter, setKindFilter] = useState<ListingKind | 'all'>(initialKind);
  const [catFilter, setCatFilter] = useState<ListingCategory | 'all'>(initialCategory);
  const [q, setQ] = useState(initialQuery);
  const [modalOpen, setModalOpen] = useState(!!autoOpenPost && canPost);
  const [form, setForm] = useState(autoOpenPost ? { ...blank, kind: autoOpenPost } : blank);
  const [ownedPhotoPath, setOwnedPhotoPath] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [offersFor, setOffersFor] = useState<Listing | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [deciding, setDeciding] = useState(false);

  const { data: listings, loading, error, refresh: refreshListings } = useRealtimeQuery<Listing>({
    table: 'marketplace_listings', familyId, deps: [familyId],
    // Works whether or not 0452 has reached this database (lib/marketplace/reserve-view.ts).
    fetcher: (sb) => readWithReserveView<Listing[]>(LISTING_COLUMNS, (columns) => sb.from('marketplace_listings').select(columns).eq('family_id', familyId)),
  });
  const { data: offers, error: offersError, refresh: refreshOffers } = useRealtimeQuery<Offer>({
    table: 'marketplace_offers', familyId, deps: [familyId],
    fetcher: (sb) => sb.from('marketplace_offers').select('*').eq('family_id', familyId),
  });

  // Neither table is in the realtime publication (lib/realtime/published-tables.ts),
  // so no event follows a write here: the board said "Posted", "Removed" or
  // "Offer declined" and went on showing what it showed before, until a reload.
  // Every write that landed re-reads both lists before it reports; an offer
  // moves its listing's status (0154's trigger, the accept RPC), so both.
  const reread = async () => { await Promise.all([refreshListings(), refreshOffers()]); };

  const memberName = (id: string | null) => members.find((m) => m.id === id)?.display_name ?? 'Someone';

  const visible = useMemo(
    () => filterListings(listings as ListingLike[], { kind: kindFilter, category: catFilter, q }),
    [listings, kindFilter, catFilter, q],
  ) as Listing[];

  const myOpenOffers = useMemo(
    () => new Set((offers ?? []).filter((o) => o.member_id === selfId && o.status === 'open').map((o) => o.listing_id)),
    [offers, selfId],
  );
  const openOfferCount = (listingId: string) => openOffersFor(listingId, offers ?? []).length;

  function openNew() { setOwnedPhotoPath(null); setForm(blank); setModalOpen(true); }
  function openEdit(l: Listing) {
    setOwnedPhotoPath(null);
    setForm({
      id: l.id, title: l.title, description: l.description ?? '', kind: l.kind as ListingKind,
      category: l.category as ListingCategory, condition: (l.condition ?? '') as '' | ListingCondition,
      price: l.price_cents ? String(l.price_cents / 100) : '',
      rent_period: (l.rent_period ?? 'day') as RentPeriod, location: l.location ?? '',
      photo_url: l.photo_url ?? '',
    });
    setModalOpen(true);
  }

  async function cleanupOwnedPhoto(path = ownedPhotoPath) {
    if (!path) return;
    const { error } = await removeMarketplacePhotoPath(createClient(), path);
    if (error) toastError(t('marketplaceModule.theUploadedPhotoCouldNot'));
    setOwnedPhotoPath((current) => (current === path ? null : current));
  }

  function closeModal() {
    setModalOpen(false);
    void cleanupOwnedPhoto();
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!canPost) return;
    if (!form.title.trim()) { toastError(t('marketplaceModule.giveYourListingATitle')); return; }
    setSaving(true);
    const sb = createClient();
    const priced = kindHasPrice(form.kind);
    const fields = {
      title: form.title.trim(),
      description: form.description.trim() || null,
      kind: form.kind,
      category: form.category,
      condition: form.condition || null,
      price_cents: priced ? dollarsToCents(form.price) : 0,
      rent_period: form.kind === 'rent' ? form.rent_period : null,
      location: form.location.trim() || null,
      photo_url: form.photo_url.trim() || null,
    };
    // A refused row is no error and zero rows: 0154 scopes these writes to the
    // listing's own seller, and RLS FILTERS an UPDATE rather than refusing it. It
    // used to say "Listing updated" and let go of the photo just uploaded for it,
    // which no listing then referenced; zero rows now takes the failure path,
    // cleanup included. The INSERT is read back for the same branch. Audit C1-S9-85.
    const { data: saved, error: err } = form.id
      ? await sb.from('marketplace_listings').update(fields).eq('id', form.id).eq('family_id', familyId).select('id')
      : await sb.from('marketplace_listings').insert({ ...fields, family_id: familyId, member_id: selfId, created_by: userId }).select('id');
    setSaving(false);
    if (err || wroteNoRows(saved)) {
      await cleanupOwnedPhoto();
      toastError(err ? describeDbError(err) : t('errors.thatChangeWasNotSaved'));
      return;
    }
    await reread();
    success(form.id ? t('marketplaceModule.listingUpdated') : t('marketplaceModule.postedToTheFamilyMarketplace'));
    setOwnedPhotoPath(null);
    setModalOpen(false);
  }

  async function remove(l: Listing) {
    if (!(await askConfirm({ title: t('confirm.removeNamed', { name: l.title }), body: t('confirm.cannotBeUndone') }))) return;
    const sb = createClient();
    // The row goes first, and the photo only once the row is really gone: a
    // listing other families hold records of is kept (the held 0505), and a
    // kept listing keeps its photo. The photo removed is the one the removed
    // row named. Whether a kept listing needs withdrawing is the server's call
    // from the row as it is now, not this screen's (lib/marketplace/remove-listing).
    // Under RLS a refused row comes back with no error and zero rows, which is
    // read as "not saved". Audit C1-S9-85.
    const outcome = await removeListing({
      deleteRow: async () => sb.from('marketplace_listings').delete()
        .eq('id', l.id).eq('family_id', familyId).select('id, photo_url'),
      withdraw: async () => sb.rpc('marketplace_set_listing_status', { p_listing: l.id, p_status: 'withdrawn' }),
      removePhoto: async (url) => removeMarketplacePhotoUrl(sb, url),
    });
    // Whatever became of the row, the board shows it; a failed or refused
    // delete changed nothing to show.
    if (outcome.kind !== 'not_saved' && outcome.kind !== 'error') await reread();
    switch (outcome.kind) {
      case 'removed': success(t('marketplaceModule.removed')); return;
      // The listing is gone; its photo is not, and nothing points at it any more.
      case 'removed_photo_left': toastError(t('marketplaceModule.removedButPhotoLeft')); return;
      case 'withdrawn': success(t('marketplaceModule.keptAndWithdrawn')); return;
      case 'already_kept': success(t('marketplaceModule.keptWithItsRecords')); return;
      case 'not_saved': toastError(t('errors.thatChangeWasNotSaved')); return;
      case 'error': toastError(describeDbError(outcome.error)); return;
    }
  }

  async function withdraw(l: Listing) {
    const sb = createClient();
    const { error: err } = await sb.rpc('marketplace_set_listing_status', { p_listing: l.id, p_status: 'withdrawn' });
    if (err) { toastError(describeDbError(err)); return; }
    await reread();
    success(t('marketplaceModule.listingWithdrawn'));
  }

  // A member expresses interest / claims → creates an open offer + flips the
  // listing to "pending" so others see it's being discussed.
  async function makeOffer(l: Listing) {
    if (busyId || !canPost || !canOffer(l as ListingLike, selfId, offers ?? [])) return;
    setBusyId(l.id);
    try {
      const sb = createClient();
      const kind = l.kind === 'sell' || l.kind === 'rent' ? 'interest' : 'claim';
      // Insert the offer; a DB trigger flips an available listing to 'pending', and
      // a partial unique index makes a second open offer a no-op ("already sent").
      // The interest carries the price on screen: accepting records the order
      // at the offer's amount when it has one, and at the listing's price by
      // then when it has none (0315), which the seller could have changed.
      const { error: err } = await sb.from('marketplace_offers').insert({
        family_id: familyId, listing_id: l.id, member_id: selfId, kind, created_by: userId,
        amount_cents: kind === 'interest' ? l.price_cents : null,
      });
      if (err) {
        if (err.code === '23505') { await reread(); success(t('marketplaceModule.youAlreadyReachedOutAbout')); return; }
        toastError(describeDbError(err)); return;
      }
      await reread();
      success(kind === 'claim' ? 'You claimed this — the owner will confirm' : 'Interest sent to the owner');
    } finally {
      setBusyId(null);
    }
  }

  // Owner accepts an offer → one atomic, ownership-checked RPC claims the listing,
  // accepts this offer, declines the rest, and records the order.
  //
  // One decision at a time. Accept, then Decline before the accept answered,
  // sent two RPCs that crossed: marketplace_accept_offer (0315) writes
  // 'accepted' with no status predicate, so it could overwrite the decline
  // this screen had just reported. The offer inbox on the listing page has
  // always held one at a time; two tabs racing is the owner's SQL.
  async function acceptOffer(l: Listing, offer: Offer) {
    if (deciding) return;
    setDeciding(true);
    try {
      const sb = createClient();
      const { error: err } = await sb.rpc('marketplace_accept_offer', { p_offer: offer.id });
      if (err) { toastError(describeDbError(err)); return; }
      await reread();
      success(t('marketplace.handedOffTo', { name: memberName(offer.member_id) }));
      setOffersFor(null);
    } finally {
      setDeciding(false);
    }
  }

  async function declineOffer(offer: Offer) {
    if (deciding) return;
    setDeciding(true);
    try {
      const sb = createClient();
      const { error: err } = await sb.rpc('marketplace_decline_offer', { p_offer: offer.id });
      if (err) { toastError(describeDbError(err)); return; }
      await reread();
      success(t('marketplaceModule.offerDeclined'));
    } finally {
      setDeciding(false);
    }
  }

  if (loading) return <SkeletonList count={5} />;
  const readError = error || offersError;
  if (readError) return <ErrorState message={typeof readError === 'string' ? readError : 'Failed to load the marketplace'} />;

  const dialogOffers = offersFor ? openOffersFor(offersFor.id, offers ?? []) : [];

  return (
    <div>
      <PageHeader
        title={t('marketplace.familyMarketplace')}
        description={t('marketplaceModule.buySellRentBorrowOr')}
        action={
          <div className="flex items-center gap-2">
            {canPost && <Button onClick={openNew} className="gap-1.5"><Plus className="h-4 w-4" /> {t('marketplace.postAListing')}</Button>}
          </div>
        }
      />

      {/* Filters */}
      <div className="mb-5 space-y-3">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
          <Input value={q} inputMode="search" enterKeyHint="search" onChange={(e) => setQ(e.target.value)} placeholder={t('marketplace.searchListings')} className="pl-9" />
        </div>
        <div className="flex flex-wrap gap-1.5">
          <FilterChip active={kindFilter === 'all'} onClick={() => setKindFilter('all')}>All</FilterChip>
          {KIND_ORDER.map((k) => (
            <FilterChip key={k} active={kindFilter === k} onClick={() => setKindFilter(k)}>{KIND_LABELS[k]}</FilterChip>
          ))}
        </div>
        <div className="flex flex-wrap gap-1.5">
          <FilterChip active={catFilter === 'all'} onClick={() => setCatFilter('all')} subtle>{t('marketplace.allCategories')}</FilterChip>
          {(Object.keys(CATEGORY_LABELS) as ListingCategory[]).map((c) => (
            <FilterChip key={c} active={catFilter === c} onClick={() => setCatFilter(c)} subtle>{CATEGORY_LABELS[c]}</FilterChip>
          ))}
        </div>
      </div>

      {visible.length === 0 ? (
        <EmptyState icon={Store} title={t('marketplace.nothingOnTheBoardYet')}
          description={t('marketplaceModule.postTheFirstItemSell')}
          action={canPost ? <Button onClick={openNew} className="gap-1.5"><Plus className="h-4 w-4" /> {t('marketplace.postAListing')}</Button> : undefined} />
      ) : (
        <>
          <p className="mb-3 text-xs text-muted">{availableCount(listings as ListingLike[])} {t('marketplace.available')} {visible.length} shown</p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {visible.map((l) => {
              const kind = l.kind as ListingKind;
              const KindIcon = KIND_ICON[kind];
              const owner = isOwner(l as ListingLike, selfId);
              const price = priceLabel(kind, l.price_cents, l.rent_period as RentPeriod | null, locale.code, t);
              const offerN = openOfferCount(l.id);
              const alreadyOffered = myOpenOffers.has(l.id);
              const offerable = canPost && canOffer(l as ListingLike, selfId, offers ?? []);
              // A live auction holding bids is not withdrawn or removed from the
              // board: withdrawing leaves every bid 'active' and nobody is told
              // (marketplace_set_listing_status does not close the bids). It
              // closes on its own at its end time.
              const holdsBids = l.sale_format === 'auction' && (l.bid_count ?? 0) > 0
                && (l.status === 'available' || l.status === 'pending');
              return (
                <div key={l.id} className="flex flex-col overflow-hidden rounded-2xl border border-border bg-surface/50">
                  <Link href={`/marketplace/item/${l.id}`} className="group block" aria-label={t('itemAction.view', { name: l.title })}>
                  <ListingImage
                    src={l.photo_url}
                    alt={l.title}
                    className="h-40 w-full object-cover transition group-hover:opacity-90"
                    fallback={
                      <div className="flex h-40 w-full items-center justify-center bg-gradient-to-br from-surface to-border transition group-hover:opacity-90">
                        <KindIcon className="h-8 w-8 text-muted" />
                      </div>
                    }
                  />
                  </Link>
                  <div className="flex flex-1 flex-col p-4">
                  <div className="flex items-start justify-between gap-2">
                    <span className={cn('inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] uppercase tracking-wide', KIND_STYLE[kind])}>
                      <KindIcon className="h-3 w-3" />{KIND_LABELS[kind]}
                    </span>
                    {price && <span className="text-sm font-semibold text-fg">{price}</span>}
                  </div>

                  <Link href={`/marketplace/item/${l.id}`} className="mt-2 font-semibold text-fg hover:text-brand-text">{l.title}</Link>
                  {l.description && <p className="mt-0.5 line-clamp-2 text-sm text-muted">{l.description}</p>}

                  <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                    <span className="inline-flex items-center gap-1"><Tag className="h-3.5 w-3.5" />{CATEGORY_LABELS[l.category as ListingCategory]}</span>
                    {l.condition && <span>{CONDITION_LABELS[l.condition as ListingCondition]}</span>}
                    {l.location && <span className="inline-flex items-center gap-1"><MapPin className="h-3.5 w-3.5" />{l.location}</span>}
                  </div>

                  <div className="mt-3 flex items-center gap-2 border-t border-border pt-3">
                    <Avatar name={memberName(l.member_id)} size={20} />
                    <span className="text-xs text-muted">{memberName(l.member_id)}{owner ? ' (you)' : ''}</span>
                    {l.status === 'claimed' && (
                      <span className="ml-auto text-[11px] text-emerald-300">{t('marketplace.claimedBy')} {memberName(l.claimed_by)}</span>
                    )}
                  </div>

                  {/* Actions */}
                  <div className="mt-3 flex items-center gap-1.5">
                    {owner ? (
                      <>
                        {offerN > 0 && l.status !== 'completed' && (
                          <Button size="sm" onClick={() => setOffersFor(l)} className="h-7 gap-1 text-xs">
                            <Inbox className="h-3.5 w-3.5" /> {offerN} {offerN === 1 ? 'offer' : 'offers'}
                          </Button>
                        )}
                        {/* No "Mark complete" here: it completed the LISTING and left
                            its confirmed order open forever (no review, a hand-off
                            panel that never went away). The order is finished on
                            the Orders page, by its seller. */}
                        {canPost && (
                          <button onClick={() => openEdit(l)} aria-label={t('marketplace.edit')} className="ml-auto rounded p-1 text-muted hover:bg-elevated hover:text-fg"><Pencil className="h-3.5 w-3.5" /></button>
                        )}
                        {l.status !== 'withdrawn' && !holdsBids && (
                          <button onClick={() => withdraw(l)} aria-label={t('marketplace.withdraw')} className={cn('rounded p-1 text-muted hover:bg-elevated hover:text-amber-300', !canPost && 'ml-auto')}><X className="h-3.5 w-3.5" /></button>
                        )}
                        {!holdsBids && (
                          <button onClick={() => remove(l)} aria-label={t('marketplace.remove')} className="rounded p-1 text-muted hover:bg-elevated hover:text-rose-400"><Trash2 className="h-3.5 w-3.5" /></button>
                        )}
                      </>
                    ) : alreadyOffered ? (
                      <span className="inline-flex items-center gap-1 text-xs text-emerald-300"><Check className="h-3.5 w-3.5" /> {kind === 'sell' || kind === 'rent' ? 'Interest sent' : 'Claim sent'}</span>
                    ) : offerable ? (
                      <Button size="sm" onClick={() => makeOffer(l)} disabled={busyId === l.id} aria-busy={busyId === l.id} className="h-7 gap-1 text-xs">
                        <HandHeart className="h-3.5 w-3.5" /> {busyId === l.id ? 'Sending…' : kind === 'sell' || kind === 'rent' ? "I'm interested" : kind === 'wanted' ? 'I have this' : 'Claim it'}
                      </Button>
                    ) : (
                      <span className="text-xs text-muted capitalize">{l.status}</span>
                    )}
                  </div>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      {/* Post / edit listing */}
      <Modal open={modalOpen} onClose={closeModal} title={form.id ? t('dialogTitle.editListing') : t('dialogTitle.postAListing')}>
        <form onSubmit={save} className="space-y-4">
          <Field label={t('marketplace.whatIsIt')} required>
            {(id) => <Input id={id} value={form.title} onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))} placeholder={t('marketplaceModule.eGKidsBalanceBike')} autoFocus />}
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('marketplace.type')}>
              {(id) => (
                <Select id={id} value={form.kind} onChange={(e) => setForm((f) => ({ ...f, kind: e.target.value as ListingKind }))}>
                  {KIND_ORDER.map((k) => <option key={k} value={k}>{KIND_LABELS[k]}</option>)}
                </Select>
              )}
            </Field>
            <Field label={t('marketplace.category')}>
              {(id) => (
                <Select id={id} value={form.category} onChange={(e) => setForm((f) => ({ ...f, category: e.target.value as ListingCategory }))}>
                  {(Object.keys(CATEGORY_LABELS) as ListingCategory[]).map((c) => <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>)}
                </Select>
              )}
            </Field>
          </div>

          {kindHasPrice(form.kind) && (
            <div className="grid grid-cols-2 gap-3">
              <Field label={form.kind === 'rent' ? 'Rate ($)' : 'Price ($)'}>
                {(id) => <Input id={id} type="number" inputMode="decimal" min={0} step="0.01" value={form.price} onChange={(e) => setForm((f) => ({ ...f, price: e.target.value }))} placeholder="0.00" />}
              </Field>
              {form.kind === 'rent' && (
                <Field label="Per">
                  {(id) => (
                    <Select id={id} value={form.rent_period} onChange={(e) => setForm((f) => ({ ...f, rent_period: e.target.value as RentPeriod }))}>
                      {(Object.keys(RENT_PERIOD_LABELS) as RentPeriod[]).map((p) => <option key={p} value={p}>{p}</option>)}
                    </Select>
                  )}
                </Field>
              )}
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <Field label={t('marketplace.condition')}>
              {(id) => (
                <Select id={id} value={form.condition} onChange={(e) => setForm((f) => ({ ...f, condition: e.target.value as '' | ListingCondition }))}>
                  <option value="">—</option>
                  {(Object.keys(CONDITION_LABELS) as ListingCondition[]).map((c) => <option key={c} value={c}>{CONDITION_LABELS[c]}</option>)}
                </Select>
              )}
            </Field>
            <Field label={t('marketplace.where')}>
              {(id) => <Input id={id} value={form.location} onChange={(e) => setForm((f) => ({ ...f, location: e.target.value }))} placeholder={t('marketplace.eGGarageShelf')} />}
            </Field>
          </div>

          <Field label={t('marketplace.photo')}>
            {() => <PhotoUpload
              value={form.photo_url}
              onChange={(url) => setForm((f) => ({ ...f, photo_url: url }))}
              onOwnedPathChange={setOwnedPhotoPath}
              userId={userId}
            />}
          </Field>

          <Field label={t('marketplace.details')}>
            {(id) => <Textarea id={id} value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} placeholder={t('marketplaceModule.sizeAgeWhyYouRe')} />}
          </Field>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={closeModal}>{t('marketplace.cancel')}</Button>
            <Button type="submit" disabled={saving}>{saving ? 'Saving…' : form.id ? 'Save changes' : 'Post it'}</Button>
          </div>
        </form>
      </Modal>

      {/* Review offers (owner) */}
      <Modal open={!!offersFor} onClose={() => setOffersFor(null)} title={offersFor ? t('marketplace.offersOn', { title: offersFor.title }) : t('marketplace.offersTitle')}>
        {dialogOffers.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted">{t('marketplace.noOpenOffersRightNow')}</p>
        ) : (
          <ul className="space-y-2">
            {dialogOffers.map((o) => (
              <li key={o.id} className="flex items-center gap-3 rounded-xl border border-border bg-surface/50 p-3">
                <Avatar name={memberName(o.member_id)} size={28} />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium text-fg">
                    {memberName(o.member_id)}
                    {/* Accepting records the order at this amount when there is one; zero is one. */}
                    {o.amount_cents != null ? <span className="font-normal text-muted"> · {offerAmountLabel(o.amount_cents, locale.code)}</span> : null}
                  </div>
                  {o.message && <p className="truncate text-xs text-muted">{o.message}</p>}
                </div>
                <Button size="sm" onClick={() => offersFor && acceptOffer(offersFor, o as Offer)} disabled={deciding} aria-busy={deciding} className="h-7 gap-1 text-xs"><Check className="h-3.5 w-3.5" /> {t('marketplace.accept')}</Button>
                <button onClick={() => declineOffer(o as Offer)} disabled={deciding} aria-label={t('marketplace.decline')} className="rounded p-1 text-muted hover:text-rose-400 disabled:opacity-50"><X className="h-4 w-4" /></button>
              </li>
            ))}
          </ul>
        )}
      </Modal>
    </div>
  );
}

function FilterChip({ active, onClick, subtle, children }: { active: boolean; onClick: () => void; subtle?: boolean; children: React.ReactNode }) {
  return (
    <button onClick={onClick}
      className={cn('rounded-lg border px-2.5 py-1 text-xs font-medium transition',
        active
          ? 'border-brand bg-brand text-white'
          : subtle
            ? 'border-border bg-surface/50 text-muted hover:text-fg'
            : 'border-border bg-surface/50 text-fg hover:bg-elevated')}>
      {children}
    </button>
  );
}
