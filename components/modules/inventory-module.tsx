'use client';

import { useId, useMemo, useRef, useState } from 'react';
import {
  PackageSearch, Plus, Search, MapPin, Trash2, Pencil, Handshake, ArrowRightLeft, ShieldCheck, Boxes, AlertTriangle, Camera, Check, CheckCircle2, ChevronRight, DoorOpen,
} from 'lucide-react';
import { useApp } from '@/components/app/app-context';
import { familyMediaPath, releaseFamilyMedia } from '@/lib/storage/family-media';
import { FormUploads } from '@/lib/storage/form-uploads';
import { useRealtimeQuery } from '@/lib/hooks/use-realtime-query';
import { createClient } from '@/lib/supabase/client';
import { readInventoryItems } from '@/lib/inventory/read-items';
import { describeDbError, wroteNoRows } from '@/lib/supabase/errors';
import { writeWasRefused } from '@/lib/supabase/write-outcome';
import { useToast } from '@/components/ui/toast';
import { PageHeader } from '@/components/app/page-header';
import { AiInsight } from '@/components/ai/ai-insight';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { Input, Field, Select, Textarea } from '@/components/ui/input';
import { SkeletonList, ErrorState, EmptyState } from '@/components/ui/states';
import { cn } from '@/lib/utils/cn';
import type { Database, Tables, HomeLocationKind, InventoryCategory, InventoryStatus } from '@/lib/database.types';
import {
  LOCATION_KINDS, ITEM_CATEGORIES, ITEM_STATUSES, CONFIRM_REASON, categoryMeta, statusMeta, locationKindMeta, locationLabel, locationTree,
  searchItems, lentOut, warrantyAlerts, valueSummary, inventorySummary, lastConfirmed,
} from '@/lib/inventory/finder';
import { useLocale, useTranslations, usePlural } from '@/components/i18n/locale-provider';
import { useFamilyClock, useFormat, useFamilyCalendarToday } from '@/components/i18n/use-format';
import type { LocaleCode } from '@/lib/i18n/locales';
import { formatCents } from '@/lib/wallet/ledger';
import { useConfirm } from '@/components/ui/confirm';
import { FamilyMediaImg } from '@/components/media/family-media-img';

type Item = Tables<'inventory_items'>;
type Location = Tables<'home_locations'>;
type Move = Tables<'inventory_moves'>;

// inventory_items.value_cents has no currency column and the form takes dollars
// ("Value ($)"), so the amount is USD. The reader's locale decides where the
// symbol goes and how the digits group (I18N-003). Replacement values are shown
// to the whole unit, as they always were here, so the cents are rounded away
// BEFORE formatting rather than by a second formatter.
const CURRENCY = 'USD';
const ITEMS_PER_PAGE = 120;
const moneyIn = (locale: LocaleCode) => (cents: number) => formatCents(Math.round(cents / 100) * 100, CURRENCY, locale);

export function InventoryModule() {
  const locale = useLocale();
  const money = moneyIn(locale.code);
  const { fmtDate: fmt } = useFormat();
  // A DATE column is its own day; a timestamp is read in the family's zone.
  const fmtDate = (d: string) => fmt(d, 'MMM d');
  const clock = useFamilyClock();
  const tr = useTranslations();
  const plural = usePlural();
  const askConfirm = useConfirm();
  const { familyId, userId, members, selfMember } = useApp();
  const { success, error: toastError } = useToast();

  const locations = useRealtimeQuery<Location>({
    table: 'home_locations', familyId,
    fetcher: (s) => s.from('home_locations').select('*').eq('family_id', familyId).order('name'),
    deps: [familyId],
  });
  const items = useRealtimeQuery<Item>({
    table: 'inventory_items', familyId,
    // Stable IDs prevent shifting offsets; concurrent edits still are not a snapshot.
    fetcher: (s) => readInventoryItems(s, familyId),
    deps: [familyId],
  });
  const moves = useRealtimeQuery<Move>({
    table: 'inventory_moves', familyId,
    // Wide enough that an item's last confirmation is still in the window after a busy month of moves.
    fetcher: (s) => s.from('inventory_moves').select('*').eq('family_id', familyId).order('moved_at', { ascending: false }).limit(400),
    deps: [familyId],
  });

  const [query, setQuery] = useState('');
  const [locationFilter, setLocationFilter] = useState<'all' | 'none' | string>('all');
  const [categoryFilter, setCategoryFilter] = useState<'all' | InventoryCategory>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | InventoryStatus>('all');
  const [itemForm, setItemForm] = useState<{ open: boolean; item: Item | null }>({ open: false, item: null });
  const [locationForm, setLocationForm] = useState<{ open: boolean; parent: Location | null; location: Location | null }>({ open: false, parent: null, location: null });
  const [moveFor, setMoveFor] = useState<Item | null>(null);
  const [lendFor, setLendFor] = useState<Item | null>(null);

  // The FAMILY's wall clock (TIME-003): the helpers below read local fields,
  // so handing them this makes their "today" the family's day, not the phone's.
  const today = useFamilyCalendarToday();
  const owned = useMemo(() => items.data.filter((i) => i.status !== 'disposed'), [items.data]);
  const hits = useMemo(() => searchItems(items.data, locations.data, query), [items.data, locations.data, query]);
  const tree = useMemo(() => locationTree(locations.data), [locations.data]);
  const summary = useMemo(() => inventorySummary(items.data, locations.data, today), [items.data, locations.data, today]);
  const loans = useMemo(() => lentOut(items.data, today), [items.data, today]);
  const warranties = useMemo(() => warrantyAlerts(items.data, today).slice(0, 5), [items.data, today]);
  const value = useMemo(() => valueSummary(items.data), [items.data]);
  const itemsIn = (locId: string) => owned.filter((i) => i.location_id === locId).length;
  const filtered = useMemo(() => {
    const base = query.trim() ? hits.map((h) => h.item) : items.data;
    return base.filter((i) =>
      (locationFilter === 'all' || (locationFilter === 'none' ? !i.location_id : i.location_id === locationFilter)) &&
      (categoryFilter === 'all' || i.category === categoryFilter) &&
      (statusFilter === 'all' ? i.status !== 'disposed' : i.status === statusFilter));
  }, [items.data, hits, query, locationFilter, categoryFilter, statusFilter]);
  // Expansion belongs to this filter/context instance, so returning to an old
  // filter does not restore a larger page from a previous browse.
  const browseScope = useMemo(() => ({ familyId, userId, query, locationFilter, categoryFilter, statusFilter }),
    [familyId, userId, query, locationFilter, categoryFilter, statusFilter]);
  const [browse, setBrowse] = useState<{ scope: object; limit: number } | null>(null);
  const visibleLimit = browse?.scope === browseScope ? browse.limit : ITEMS_PER_PAGE;
  const visibleItems = filtered.slice(0, visibleLimit);
  const itemsListId = useId();
  const memberName = (id: string | null) => members.find((m) => m.id === id)?.display_name ?? null;

  async function deleteItem(item: Item) {
    if (!(await askConfirm({ title: tr('confirm.removeNamed', { name: item.name }), body: tr('confirm.cannotBeUndone') }))) return;
    // Under RLS a refused row comes back with no error and zero rows, which this used to report as done. Audit C1-S9-80.
    const supabase = createClient();
    const { data: removed, error } = await supabase.from('inventory_items').delete().eq('id', item.id).select('id');
    if (error) return toastError(describeDbError(error));
    if (wroteNoRows(removed)) return toastError(tr('errors.thatChangeWasNotSaved'));
    // Published without REPLICA IDENTITY FULL, so the family_id-filtered
    // channel never hears this DELETE: the confirmed delete drops the row from
    // the screen here, or it stays until a reload (H3).
    items.setData((rows) => rows.filter((row) => row.id !== item.id));
    // inventory_moves.item_id is ON DELETE CASCADE (0242), so the database took
    // this item's moves with it, and that table is DELETE-blind too: drop them
    // here, or 'Recent moves' keeps them as "Item: …" until a reload (H3).
    moves.setData((rows) => rows.filter((row) => row.item_id !== item.id));
    // The photo goes with the row, after the row (SEC-015): the family-media
    // bucket serves an object to anyone holding its URL, and nothing points at
    // this one any more (H2).
    if (item.photo_path) {
      const removal = await releaseFamilyMedia(supabase, item.photo_path, { familyId, folder: 'inventory' });
      if (removal.error) {
        console.error('[inventory] photo survived its deleted item', { itemId: item.id }, removal.error);
        return toastError(tr('inventoryModule.itemRemovedButPhotoKept'));
      }
    }
    success(tr('inventoryModule.itemRemoved'));
  }

  async function setStatus(item: Item, status: InventoryStatus) {
    const patch: Database['public']['Tables']['inventory_items']['Update'] = { status };
    if (status !== 'lent') { patch.lent_to = null; patch.lent_on = null; }
    const { data: updated, error } = await createClient().from('inventory_items').update(patch).eq('id', item.id).select('id');
    if (error) return toastError(describeDbError(error));
    if (wroteNoRows(updated)) return toastError(tr('errors.thatChangeWasNotSaved'));
    success(`${item.name}: ${statusMeta(status).label}`);
  }

  // "Yes, it is still here": a move with from = to and reason 'confirmed'.
  // The card reads "last confirmed" from that row, so nothing is shown that
  // was not recorded — and the insert is guarded like every other write here.
  async function confirmHere(item: Item) {
    const { error } = await createClient().from('inventory_moves').insert({
      family_id: familyId, item_id: item.id, from_location_id: item.location_id, to_location_id: item.location_id,
      moved_by: selfMember?.id ?? null, reason: CONFIRM_REASON, created_by: userId,
    });
    if (error) return toastError(describeDbError(error));
    success(tr('inventoryModule.confirmedHere', { name: item.name }));
  }

  async function deleteLocation(location: Location) {
    const count = itemsIn(location.id);
    if (!(await askConfirm({ title: tr('confirm.deleteNamed', { name: location.name }), body: count ? tr('inventory.itemsLoseLocation') : tr('confirm.cannotBeUndone') }))) return;
    const { data: removed2, error } = await createClient().from('home_locations').delete().eq('id', location.id).select('id');
    if (error) return toastError(describeDbError(error));
    if (wroteNoRows(removed2)) return toastError(tr('errors.thatChangeWasNotSaved'));
    // Published without REPLICA IDENTITY FULL, so the family_id-filtered
    // channel never hears this DELETE: the confirmed delete drops the row from
    // the screen here, or it stays until a reload (H3).
    // A leaf location left in the pickers (LocationOptions) was offered to the
    // next save and refused by the foreign key. Items that pointed at it had
    // location_id set null by the database; those are UPDATEs and arrive.
    locations.setData((rows) => rows.filter((row) => row.id !== location.id));
    success(tr('inventoryModule.locationDeleted'));
  }

  const loading = locations.loading || items.loading || moves.loading;
  const error = locations.error || items.error || moves.error;
  const refresh = () => { void locations.refresh(); void items.refresh(); void moves.refresh(); };
  if (loading) return <SkeletonList />;
  if (error) return <ErrorState message={tr('inventoryModule.couldNotLoadTheHome')} onRetry={refresh} />;

  return (
    <div className="space-y-6">
      <PageHeader
        title={tr('inventory.homeInventory')}
        description={tr('inventoryModule.whereEverythingLivesAskWhere')}
        action={
          <div className="flex items-center gap-2">
            <AiInsight kind="inventory" iconOnly />
            <Button variant="secondary" onClick={() => setLocationForm({ open: true, parent: null, location: null })}><DoorOpen className="h-4 w-4" /> {tr('inventory.addRoom')}</Button>
            <Button onClick={() => setItemForm({ open: true, item: null })}><Plus className="h-4 w-4" /> {tr('inventory.addItem')}</Button>
          </div>
        }
      />

      {/* Where is it? */}
      <div className="rounded-2xl border border-brand/20 bg-brand/5 p-5">
        <label className="flex items-center gap-3 rounded-xl border border-border bg-surface/70 px-3 py-2 focus-within:ring-2 focus-within:ring-brand focus-within:ring-offset-2 focus-within:ring-offset-bg">
          <Search className="h-5 w-5 shrink-0 text-brand-text" />
          <input
            value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr('inventory.whereIsThePassportSkiHelmet')}
            aria-label={tr('inventory.searchTheInventory')} className="min-h-10 w-full bg-transparent text-base outline-none placeholder:text-muted"
          />
          {query && <button onClick={() => setQuery('')} className="text-xs text-muted hover:text-fg">{tr('inventory.clear')}</button>}
        </label>
        {query.trim() && (
          <ul className="mt-3 space-y-1.5">
            {hits.length === 0 ? <li className="text-sm text-muted">{tr('inventory.nothingMatches')}{query}{tr('inventory.tryABrandTagSerialOr')}</li> : null}
            {hits.slice(0, 6).map((h) => {
              const confirmed = lastConfirmed(moves.data, h.item.id);
              return (
                <li key={h.item.id} className="flex items-center gap-3 rounded-xl border border-border bg-surface/60 px-3 py-2">
                  <span className="text-xl">{categoryMeta(h.item.category).emoji}</span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold">{h.item.name}{h.item.quantity > 1 ? ` ×${h.item.quantity}` : ''}</p>
                    <p className="truncate text-xs text-muted"><MapPin className="mr-1 inline h-3 w-3" />{h.where}{h.item.status !== 'in_place' ? ` · ${statusMeta(h.item.status).label}${h.item.lent_to ? ` to ${h.item.lent_to}` : ''}` : ''}{confirmed ? ` · ${tr('inventory.lastConfirmed')} ${fmtDate(confirmed.at)}` : ''}</p>
                  </div>
                  <Button size="sm" variant="secondary" onClick={() => confirmHere(h.item)} title={tr('inventory.confirmItsHere')}><CheckCircle2 className="h-3.5 w-3.5" /> {tr('inventory.confirmItsHere')}</Button>
                  <Button size="sm" variant="secondary" onClick={() => setMoveFor(h.item)}><ArrowRightLeft className="h-3.5 w-3.5" /> {tr('inventory.moved')}</Button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Summary + alerts */}
      <div className="grid gap-4 md:grid-cols-3">
        <div className="rounded-2xl border border-border bg-surface/40 p-5">
          <div className="flex items-center gap-2 text-sm font-semibold"><Boxes className="h-4 w-4 text-brand-text" /> {tr('inventory.catalog')}</div>
          <p className="mt-2 text-xl font-bold">{summary.text}</p>
          <p className="mt-1 text-xs text-muted">{summary.rooms} {tr('inventory.rooms')} {summary.unlocated} {tr('inventory.withoutALocation')}{summary.overdueLoans ? ` · ${plural('inventory.loansOverdue', summary.overdueLoans)}` : ''}</p>
        </div>
        <div className="rounded-2xl border border-border bg-surface/40 p-5">
          <div className="flex items-center gap-2 text-sm font-semibold"><ShieldCheck className="h-4 w-4 text-brand-text" /> {tr('inventory.replacementValue')}</div>
          <p className="mt-2 text-xl font-bold">{value.valuedItems ? money(value.totalCents) : '—'}</p>
          <p className="mt-1 text-xs text-muted">{value.valuedItems
            ? tr('inventoryModule.valuedItemsTop', {
              count: value.valuedItems,
              top: value.byCategory.slice(0, 2).map((c) => `${categoryMeta(c.category).label} ${money(c.cents)}`).join(', '),
            })
            : tr('inventoryModule.addValuesForInsurance')}</p>
        </div>
        <div className={cn('rounded-2xl border p-5', loans.some((l) => l.overdue) || warranties.length ? 'border-amber-500/30 bg-amber-500/10' : 'border-border bg-surface/40')}>
          <div className="flex items-center gap-2 text-sm font-semibold"><AlertTriangle className="h-4 w-4 text-amber-300" /> {tr('inventory.needsAttention')}</div>
          {loans.length === 0 && warranties.length === 0 ? <p className="mt-2 text-sm text-muted">{tr('inventory.noOpenLoansOrExpiringWarranties')}</p> : (
            <ul className="mt-2 space-y-1 text-xs">
              {loans.slice(0, 3).map((l) => <li key={l.item.id} className={l.overdue ? 'text-amber-200' : 'text-muted'}><Handshake className="mr-1 inline h-3 w-3" />{l.item.name} → {l.item.lent_to || 'someone'}{l.days !== null ? ` · ${l.days}d` : ''}{l.overdue ? ' · overdue' : ''}</li>)}
              {warranties.slice(0, 3).map((w) => <li key={w.item.id} className={w.state === 'expired' ? 'text-muted' : 'text-amber-200'}><ShieldCheck className="mr-1 inline h-3 w-3" />{w.item.name}{tr('inventory.warranty')} {w.state === 'expired' ? `expired ${Math.abs(w.days)}d ago` : `ends in ${w.days}d`}</li>)}
            </ul>
          )}
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[280px_1fr]">
        {/* Rooms + containers */}
        <div className="rounded-2xl border border-border bg-surface/40 p-4">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-sm font-semibold">{tr('inventory.rooms')}</span>
            <button onClick={() => setLocationFilter('all')} className={cn('text-xs', locationFilter === 'all' ? 'text-brand-text' : 'text-muted hover:text-fg')}>{tr('inventory.allItems')}</button>
          </div>
          {tree.length === 0 ? <p className="text-xs text-muted">{tr('inventory.addRoomsThenShelvesBinsAnd')}</p> : (
            <ul className="space-y-1">
              {tree.map(({ location, children }) => (
                <li key={location.id}>
                  <div className="group flex items-center gap-1">
                    <button onClick={() => setLocationFilter(location.id)} className={cn('flex min-h-9 flex-1 items-center gap-2 rounded-lg px-2 text-left text-sm coarse:min-h-11', locationFilter === location.id ? 'bg-brand/15 text-brand-text' : 'hover:bg-elevated')}>
                      <span>{locationKindMeta(location.kind).emoji}</span><span className="truncate">{location.name}</span><span className="ml-auto text-xs text-muted">{itemsIn(location.id)}</span>
                    </button>
                    <button onClick={() => setLocationForm({ open: true, parent: location, location: null })} aria-label={tr('inventory.addContainerIn', { name: location.name })} className="rounded p-1 text-muted opacity-100 sm:opacity-0 hover:text-fg sm:group-hover:opacity-100 focus-visible:opacity-100 coarse:opacity-100"><Plus className="h-3.5 w-3.5" /></button>
                    <button onClick={() => setLocationForm({ open: true, parent: null, location })} aria-label={tr('itemAction.edit', { name: location.name })} className="rounded p-1 text-muted opacity-100 sm:opacity-0 hover:text-fg sm:group-hover:opacity-100 focus-visible:opacity-100 coarse:opacity-100"><Pencil className="h-3.5 w-3.5" /></button>
                    <button onClick={() => deleteLocation(location)} aria-label={tr('itemAction.delete', { name: location.name })} className="rounded p-1 text-muted opacity-100 sm:opacity-0 hover:text-rose-400 sm:group-hover:opacity-100 focus-visible:opacity-100 coarse:opacity-100"><Trash2 className="h-3.5 w-3.5" /></button>
                  </div>
                  {children.length > 0 && (
                    <ul className="ml-4 border-l border-border pl-2">
                      {children.map((c) => (
                        <li key={c.id} className="group flex items-center gap-1">
                          <button onClick={() => setLocationFilter(c.id)} className={cn('flex min-h-8 flex-1 items-center gap-2 rounded-lg px-2 text-left text-xs coarse:min-h-11', locationFilter === c.id ? 'bg-brand/15 text-brand-text' : 'text-muted hover:bg-elevated hover:text-fg')}>
                            <ChevronRight className="h-3 w-3" /><span className="truncate">{c.name}</span><span className="ml-auto">{itemsIn(c.id)}</span>
                          </button>
                          <button onClick={() => deleteLocation(c)} aria-label={tr('itemAction.delete', { name: c.name })} className="rounded p-1 text-muted opacity-100 sm:opacity-0 hover:text-rose-400 sm:group-hover:opacity-100 focus-visible:opacity-100 coarse:opacity-100"><Trash2 className="h-3 w-3" /></button>
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
              <li><button onClick={() => setLocationFilter('none')} className={cn('flex min-h-9 w-full items-center gap-2 rounded-lg px-2 text-left text-sm coarse:min-h-11', locationFilter === 'none' ? 'bg-brand/15 text-brand-text' : 'text-muted hover:bg-elevated hover:text-fg')}>{tr('inventory.noLocation')} <span className="ml-auto text-xs">{owned.filter((i) => !i.location_id).length}</span></button></li>
            </ul>
          )}
        </div>

        {/* Items */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Select value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value as 'all' | InventoryCategory)} aria-label={tr('inventory.category')} className="w-auto">
              <option value="all">{tr('inventory.allCategories')}</option>
              {ITEM_CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.emoji} {c.label}</option>)}
            </Select>
            <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as 'all' | InventoryStatus)} aria-label={tr('inventory.status')} className="w-auto">
              <option value="all">{tr('inventory.owned')}</option>
              {ITEM_STATUSES.map((s) => <option key={s.value} value={s.value}>{s.emoji} {s.label}</option>)}
            </Select>
            <span className="text-xs text-muted">{plural('inventory.itemCount', filtered.length)}</span>
          </div>
          {items.data.length === 0 ? (
            <EmptyState icon={PackageSearch} title={tr('inventory.nothingCataloguedYet')} description={tr('inventoryModule.startWithTheThingsYou')} action={<Button onClick={() => setItemForm({ open: true, item: null })}><Plus className="h-4 w-4" /> {tr('inventory.addTheFirstItem')}</Button>} />
          ) : filtered.length === 0 ? (
            <p className="rounded-2xl border border-dashed border-border px-4 py-8 text-center text-sm text-muted">{tr('inventory.noItemsMatchTheseFilters')}</p>
          ) : (
            <div className="space-y-3">
            <ul id={itemsListId} className="grid gap-2 md:grid-cols-2">
              {visibleItems.map((item) => {
                const confirmed = lastConfirmed(moves.data, item.id);
                return (
                  <li key={item.id} className="group flex items-center gap-3 rounded-2xl border border-border bg-surface/40 px-3 py-2.5">
                    <FamilyMediaImg src={item.photo_path} alt="" className="h-11 w-11 shrink-0 rounded-xl object-cover"
                      fallback={<span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-brand/10 text-xl">{categoryMeta(item.category).emoji}</span>} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{item.name}{item.quantity > 1 ? <span className="text-muted"> ×{item.quantity}</span> : null}</p>
                      <p className="truncate text-xs text-muted"><MapPin className="mr-0.5 inline h-3 w-3" />{locationLabel(locations.data, item.location_id)}{item.brand ? ` · ${item.brand}` : ''}{item.value_cents ? ` · ${money(item.value_cents)}` : ''}{memberName(item.owner_member_id) ? ` · ${memberName(item.owner_member_id)}’s` : ''}</p>
                      {item.status !== 'in_place' && <p className="text-[11px] text-amber-300">{statusMeta(item.status).emoji} {statusMeta(item.status).label}{item.lent_to ? ` to ${item.lent_to}` : ''}{item.lent_on ? ` since ${fmtDate(item.lent_on)}` : ''}</p>}
                      {confirmed && <p className="text-[11px] text-muted"><CheckCircle2 className="mr-0.5 inline h-3 w-3" />{tr('inventory.lastConfirmed')} {fmtDate(confirmed.at)}</p>}
                    </div>
                    <div className="flex items-center gap-0.5 opacity-70 transition group-hover:opacity-100">
                      <button onClick={() => confirmHere(item)} aria-label={`${tr('inventory.confirmItsHere')}: ${item.name}`} title={tr('inventory.confirmItsHere')} className="rounded-lg p-1.5 text-muted hover:text-fg"><CheckCircle2 className="h-4 w-4" /></button>
                      <button onClick={() => setMoveFor(item)} aria-label={tr('itemAction.move', { name: item.name })} title={tr('inventory.movedTo')} className="rounded-lg p-1.5 text-muted hover:text-fg"><ArrowRightLeft className="h-4 w-4" /></button>
                      {item.status === 'lent'
                        ? <button onClick={() => setStatus(item, 'in_place')} aria-label={tr('itemAction.returned', { name: item.name })} title={tr('inventory.returned')} className="rounded-lg p-1.5 text-muted hover:text-fg"><Check className="h-4 w-4" /></button>
                        : <button onClick={() => setLendFor(item)} aria-label={tr('itemAction.lend', { name: item.name })} title={tr('inventory.lendOut')} className="rounded-lg p-1.5 text-muted hover:text-fg"><Handshake className="h-4 w-4" /></button>}
                      <button onClick={() => setItemForm({ open: true, item })} aria-label={tr('itemAction.edit', { name: item.name })} className="rounded-lg p-1.5 text-muted hover:text-fg"><Pencil className="h-4 w-4" /></button>
                      <button onClick={() => deleteItem(item)} aria-label={tr('itemAction.remove', { name: item.name })} className="rounded-lg p-1.5 text-muted hover:text-rose-400"><Trash2 className="h-4 w-4" /></button>
                    </div>
                  </li>
                );
              })}
            </ul>
            {visibleItems.length < filtered.length && (
              <Button variant="secondary" aria-controls={itemsListId} onClick={() => setBrowse((current) => ({
                scope: browseScope,
                limit: (current?.scope === browseScope ? current.limit : ITEMS_PER_PAGE) + ITEMS_PER_PAGE,
              }))}>{tr('more.more')}</Button>
            )}
            </div>
          )}
        </div>
      </div>

      {moves.data.length > 0 && (
        <div className="rounded-2xl border border-border bg-surface/40 p-5">
          <div className="mb-3 flex items-center gap-2 text-sm font-semibold"><ArrowRightLeft className="h-4 w-4 text-brand-text" /> {tr('inventory.recentMoves')}</div>
          <ul className="space-y-1.5">
            {moves.data.slice(0, 6).map((m) => {
              const item = items.data.find((i) => i.id === m.item_id);
              return (
                <li key={m.id} className="flex items-center gap-3 rounded-xl border border-border px-3 py-2 text-sm">
                  <span className="w-14 shrink-0 text-xs text-muted">{fmtDate(m.moved_at)}</span>
                  {m.reason === CONFIRM_REASON && m.from_location_id === m.to_location_id
                    ? <span className="min-w-0 flex-1 truncate"><CheckCircle2 className="mr-1 inline h-3.5 w-3.5 text-emerald-400" />{item?.name ?? 'Item'}: {tr('inventory.lastConfirmed').toLowerCase()} · {locationLabel(locations.data, m.to_location_id)}</span>
                    : <span className="min-w-0 flex-1 truncate">{item?.name ?? 'Item'}: {locationLabel(locations.data, m.from_location_id)} → {locationLabel(locations.data, m.to_location_id)}</span>}
                  <span className="shrink-0 text-xs text-muted">{memberName(m.moved_by) ?? ''}{m.reason && m.reason !== CONFIRM_REASON ? ` · ${m.reason.replace(' [seed:inventory]', '')}` : ''}</span>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {itemForm.open && (
        <ItemForm familyId={familyId} userId={userId} members={members} locations={locations.data} item={itemForm.item} defaultLocationId={locationFilter !== 'all' && locationFilter !== 'none' ? locationFilter : null}
          onClose={() => setItemForm({ open: false, item: null })}
          // Closes THIS opening, read when the save calls back: by then the
          // person may have dismissed it and opened another, whose draft a
          // plain close would discard (HD1). Each opening is a new object.
          onSaved={(msg) => { setItemForm((now) => (now === itemForm ? { open: false, item: null } : now)); success(msg); }} />
      )}
      {locationForm.open && (
        <LocationForm familyId={familyId} userId={userId} locations={locations.data} parent={locationForm.parent} location={locationForm.location}
          onClose={() => setLocationForm({ open: false, parent: null, location: null })} onSaved={(msg) => { setLocationForm({ open: false, parent: null, location: null }); success(msg); }} />
      )}
      {moveFor && (
        <MoveForm familyId={familyId} userId={userId} memberId={selfMember?.id ?? null} item={moveFor} locations={locations.data}
          onClose={() => setMoveFor(null)} onSaved={() => { setMoveFor(null); success(tr('inventoryModule.moveLogged')); }} />
      )}
      {lendFor && (
        <LendForm item={lendFor} onClose={() => setLendFor(null)} onSaved={() => { setLendFor(null); success(tr('modules.markedLentOut', { name: lendFor.name })); }} />
      )}
    </div>
  );
}

function LocationOptions({ locations }: { locations: Location[] }) {
  const tr = useTranslations();
  return (
    <>
      <option value="">{tr('inventory.noLocation')}</option>
      {locationTree(locations).flatMap(({ location, children }) => [
        <option key={location.id} value={location.id}>{locationKindMeta(location.kind).emoji} {location.name}</option>,
        ...children.map((c) => <option key={c.id} value={c.id}>&nbsp;&nbsp;› {c.name}</option>),
      ])}
    </>
  );
}

function ItemForm({ familyId, userId, members, locations, item, defaultLocationId, onClose, onSaved }: {
  familyId: string; userId: string; members: Tables<'family_members'>[]; locations: Location[]; item: Item | null; defaultLocationId: string | null;
  onClose: () => void; onSaved: (message: string) => void;
}) {
  const tr = useTranslations();
  const { error: toastError } = useToast();
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [photoPath, setPhotoPath] = useState<string | null>(item?.photo_path ?? null);
  // Every object this form put in the bucket. Whatever the saved row does not
  // end up pointing at — a photo replaced before saving, or everything when
  // the form is closed unsaved — is removed rather than left behind (H2). But
  // never while a save in flight can still make the row point at it, and an
  // upload that lands after the form closed goes as it lands (HC1): see
  // lib/storage/form-uploads.ts.
  const session = useRef<FormUploads | null>(null);
  if (session.current === null) session.current = new FormUploads(item?.photo_path ?? null, releaseUnreferenced);
  const uploads = session.current;

  /** Remove objects nothing points at. Logged, not shown: the save stands either way. */
  async function releaseUnreferenced(paths: string[]) {
    const supabase = createClient();
    for (const path of paths) {
      const removal = await releaseFamilyMedia(supabase, path, { familyId, folder: 'inventory' });
      if (removal.error) console.error('[inventory] could not remove an unreferenced photo', removal.error);
    }
  }

  /**
   * Close without saving — Cancel, Escape, the X or the backdrop, all of which
   * stay live during a save. A save already sent decides what its photo becomes.
   */
  function abandon() {
    void uploads.dismiss();
    onClose();
  }

  async function uploadPhoto(file: File) {
    if (file.size > 25 * 1024 * 1024) { toastError(tr('validation.photoTooLarge', { max: 25 })); return; }
    setUploading(true);
    try {
      const path = familyMediaPath(familyId, 'inventory', file.name);
      const { data: stored, error: upErr } = await createClient().storage.from('family-media').upload(path, file, { upsert: false });
      if (upErr || !stored) { toastError(describeDbError(upErr)); return; }
      // False when the form closed while this was uploading: nothing will save it, so it is already gone.
      if (uploads.landed(stored.path)) setPhotoPath(stored.path);
    } finally {
      setUploading(false);
    }
  }

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const name = String(f.get('name') ?? '').trim();
    if (!name) return toastError(tr('inventoryModule.nameIsRequired'));
    setLoading(true);
    const payload = {
      name,
      category: String(f.get('category') ?? 'other') as InventoryCategory,
      location_id: String(f.get('location_id') ?? '') || null,
      owner_member_id: String(f.get('owner_member_id') ?? '') || null,
      quantity: Math.max(0, Number(f.get('quantity') ?? 1)),
      value_cents: f.get('value') ? Math.round(Number(f.get('value')) * 100) : null,
      purchased_on: String(f.get('purchased_on') ?? '') || null,
      brand: String(f.get('brand') ?? '').trim() || null,
      model: String(f.get('model') ?? '').trim() || null,
      serial_number: String(f.get('serial_number') ?? '').trim() || null,
      warranty_until: String(f.get('warranty_until') ?? '') || null,
      tags: String(f.get('tags') ?? '').split(',').map((t) => t.trim().toLowerCase()).filter(Boolean),
      photo_path: photoPath,
      notes: String(f.get('notes') ?? '').trim() || null,
    };
    const supabase = createClient();
    const settle = uploads.send(photoPath);
    const { data: saved, error } = item
      ? await supabase.from('inventory_items').update(payload).eq('id', item.id).select('id')
      : await supabase.from('inventory_items').insert({ family_id: familyId, created_by: userId, ...payload }).select('id');
    setLoading(false);
    // A refused write committed nothing; a lost reply may have, so its photo stays.
    if (error) { void settle(writeWasRefused(error) ? 'refused' : 'unanswered'); return toastError(describeDbError(error)); }
    if (wroteNoRows(saved)) { void settle('refused'); return toastError(tr('errors.thatChangeWasNotSaved')); }
    // Only now that the row is confirmed to point at `photoPath`: the photo it
    // used to have (replaced or removed) and any other upload from this form.
    await settle('saved');
    // Reported however the form was left meanwhile — dismissed while the
    // request was in flight, or while the old photo was being removed — since
    // the item is saved all the same. onSaved closes this form only if it is
    // still the one on screen, so a form opened since keeps its draft (HD1).
    onSaved(item ? 'Item updated' : 'Item added');
  }

  return (
    <Modal open title={item ? `Edit · ${item.name}` : 'Add an item'} onClose={abandon}>
      <form onSubmit={onSubmit} className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label={tr('inventory.name')} required>{(id) => <Input id={id} name="name" autoFocus defaultValue={item?.name ?? ''} placeholder={tr('inventory.skiHelmet')} />}</Field>
          <Field label={tr('inventory.category')}>{(id) => <Select id={id} name="category" defaultValue={item?.category ?? 'other'}>{ITEM_CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.emoji} {c.label}</option>)}</Select>}</Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label={tr('inventory.where')} hint={tr('inventoryModule.roomContainer')}>{(id) => <Select id={id} name="location_id" defaultValue={item?.location_id ?? defaultLocationId ?? ''}><LocationOptions locations={locations} /></Select>}</Field>
          <Field label={tr('inventory.whose')}>{(id) => <Select id={id} name="owner_member_id" defaultValue={item?.owner_member_id ?? ''}><option value="">{tr('inventory.theFamily')}</option>{members.map((m) => <option key={m.id} value={m.id}>{m.display_name}</option>)}</Select>}</Field>
        </div>
        <div className="grid grid-cols-3 gap-3">
          <Field label={tr('inventory.quantity')}>{(id) => <Input id={id} name="quantity" type="number" min={0} defaultValue={item?.quantity ?? 1} />}</Field>
          <Field label={tr('inventory.value')} hint={tr('inventoryModule.forInsurance')}>{(id) => <Input id={id} name="value" type="number" inputMode="decimal" step="0.01" min="0" defaultValue={item?.value_cents != null ? (item.value_cents / 100).toFixed(2) : ''} />}</Field>
          <Field label={tr('inventory.purchased')}>{(id) => <Input id={id} name="purchased_on" type="date" defaultValue={item?.purchased_on ?? ''} />}</Field>
        </div>
        <div className="grid grid-cols-3 gap-3">
          <Field label={tr('inventory.brand')}>{(id) => <Input id={id} name="brand" defaultValue={item?.brand ?? ''} />}</Field>
          <Field label={tr('inventory.model')}>{(id) => <Input id={id} name="model" defaultValue={item?.model ?? ''} />}</Field>
          <Field label={tr('inventory.serial')}>{(id) => <Input id={id} name="serial_number" defaultValue={item?.serial_number ?? ''} />}</Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label={tr('inventory.warrantyUntil')}>{(id) => <Input id={id} name="warranty_until" type="date" defaultValue={item?.warranty_until ?? ''} />}</Field>
          <Field label={tr('inventory.tags')} hint="Comma-separated">{(id) => <Input id={id} name="tags" defaultValue={item?.tags.join(', ') ?? ''} placeholder={tr('inventory.travelInsured')} />}</Field>
        </div>
        <div className="flex items-center gap-3">
          <FamilyMediaImg src={photoPath} alt="" className="h-12 w-12 rounded-xl object-cover"
            fallback={<span className="grid h-12 w-12 place-items-center rounded-xl bg-brand/10 text-muted"><Camera className="h-5 w-5" /></span>} />
          <label className="cursor-pointer text-sm text-brand-text">
            {uploading ? 'Uploading…' : photoPath ? 'Replace photo' : 'Add a photo'}
            <input type="file" accept="image/*" className="sr-only" onChange={(e) => { const file = e.target.files?.[0]; if (file) void uploadPhoto(file); }} />
          </label>
          {photoPath && <button type="button" onClick={() => setPhotoPath(null)} className="text-xs text-muted hover:text-rose-400">{tr('inventory.remove')}</button>}
        </div>
        <Field label={tr('inventory.notes')}>{(id) => <Textarea id={id} name="notes" defaultValue={item?.notes ?? ''} placeholder={tr('inventory.receiptInTheWarrantyFolderCharger')} />}</Field>
        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="ghost" onClick={abandon}>{tr('inventory.cancel')}</Button>
          <Button type="submit" loading={loading || uploading}>{item ? 'Save changes' : 'Add item'}</Button>
        </div>
      </form>
    </Modal>
  );
}

function LocationForm({ familyId, userId, locations, parent, location, onClose, onSaved }: {
  familyId: string; userId: string; locations: Location[]; parent: Location | null; location: Location | null; onClose: () => void; onSaved: (message: string) => void;
}) {
  const tr = useTranslations();
  const { error: toastError } = useToast();
  const [loading, setLoading] = useState(false);
  const rooms = locations.filter((l) => !l.parent_id && l.id !== location?.id);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const name = String(f.get('name') ?? '').trim();
    if (!name) return toastError(tr('inventoryModule.nameIsRequired'));
    setLoading(true);
    const payload = { name, kind: String(f.get('kind') ?? 'room') as HomeLocationKind, parent_id: String(f.get('parent_id') ?? '') || null, notes: String(f.get('notes') ?? '').trim() || null };
    const supabase = createClient();
    const { data: saved2, error } = location
      ? await supabase.from('home_locations').update(payload).eq('id', location.id).select('id')
      : await supabase.from('home_locations').insert({ family_id: familyId, created_by: userId, ...payload }).select('id');
    setLoading(false);
    if (error) return toastError(describeDbError(error));
    if (wroteNoRows(saved2)) return toastError(tr('errors.thatChangeWasNotSaved'));
    onSaved(location ? tr('inventory.locationUpdated') : parent ? tr('inventory.addedTo', { name: parent.name }) : tr('inventory.roomAdded'));
  }

  return (
    <Modal open title={location ? tr('inventory.editLocation', { name: location.name }) : parent ? tr('inventory.addContainerIn', { name: parent.name }) : tr('inventory.addRoomOrArea')} onClose={onClose}>
      <form onSubmit={onSubmit} className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label={tr('inventory.name')} required>{(id) => <Input id={id} name="name" autoFocus defaultValue={location?.name ?? ''} placeholder={parent ? tr('uiText.shelfBBlueTote') : tr('uiText.garage')} />}</Field>
          <Field label={tr('inventory.kind')}>{(id) => <Select id={id} name="kind" defaultValue={location?.kind ?? (parent ? 'box' : 'room')}>{LOCATION_KINDS.map((k) => <option key={k.value} value={k.value}>{k.emoji} {k.label}</option>)}</Select>}</Field>
        </div>
        <Field label={tr('inventory.inside')} hint={tr('inventoryModule.leaveEmptyForATop')}>{(id) => <Select id={id} name="parent_id" defaultValue={location?.parent_id ?? parent?.id ?? ''}><option value="">{tr('inventory.topLevel')}</option>{rooms.map((r) => <option key={r.id} value={r.id}>{locationKindMeta(r.kind).emoji} {r.name}</option>)}</Select>}</Field>
        <Field label={tr('inventory.notes')}>{(id) => <Textarea id={id} name="notes" defaultValue={location?.notes ?? ''} placeholder={tr('inventory.keyIsOnTheHookBy')} />}</Field>
        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="ghost" onClick={onClose}>{tr('inventory.cancel')}</Button>
          <Button type="submit" loading={loading}>{location ? 'Save' : 'Add'}</Button>
        </div>
      </form>
    </Modal>
  );
}

function MoveForm({ familyId, userId, memberId, item, locations, onClose, onSaved }: {
  familyId: string; userId: string; memberId: string | null; item: Item; locations: Location[]; onClose: () => void; onSaved: () => void;
}) {
  const tr = useTranslations();
  const { error: toastError } = useToast();
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const to = String(f.get('to_location_id') ?? '') || null;
    setLoading(true);
    const supabase = createClient();
    // The move licenses the history row below. One that matched nothing used to
    // record a move for an item still where it was. Audit C1-S9-80.
    const { data: moved, error } = await supabase.from('inventory_items').update({ location_id: to, status: item.status === 'lost' ? 'in_place' : item.status }).eq('id', item.id).select('id');
    if (error) { setLoading(false); return toastError(describeDbError(error)); }
    if (wroteNoRows(moved)) { setLoading(false); return toastError(tr('errors.thatChangeWasNotSaved')); }
    const { error: moveError } = await supabase.from('inventory_moves').insert({
      family_id: familyId, item_id: item.id, from_location_id: item.location_id, to_location_id: to, moved_by: memberId,
      reason: String(f.get('reason') ?? '').trim() || null, created_by: userId,
    });
    setLoading(false);
    if (moveError) return toastError(describeDbError(moveError));
    onSaved();
  }

  return (
    <Modal open title={tr('inventory.movedTitle', { name: item.name })} description={tr('inventory.currentlyAt', { place: locationLabel(locations, item.location_id) })} onClose={onClose}>
      <form onSubmit={onSubmit} className="space-y-4">
        <Field label={tr('inventory.nowIn')}>{(id) => <Select id={id} name="to_location_id" defaultValue={item.location_id ?? ''}><LocationOptions locations={locations} /></Select>}</Field>
        <Field label="Why">{(id) => <Input id={id} name="reason" placeholder={tr('inventory.springCleanBackFromRepair')} />}</Field>
        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="ghost" onClick={onClose}>{tr('inventory.cancel')}</Button>
          <Button type="submit" loading={loading}><ArrowRightLeft className="h-4 w-4" /> {tr('inventory.logMove')}</Button>
        </div>
      </form>
    </Modal>
  );
}

function LendForm({ item, onClose, onSaved }: { item: Item; onClose: () => void; onSaved: () => void }) {
  const tr = useTranslations();
  const { todayKey } = useFamilyClock();
  const { error: toastError } = useToast();
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const to = String(f.get('lent_to') ?? '').trim();
    if (!to) return toastError(tr('inventoryModule.whoHasIt'));
    setLoading(true);
    const { data: lent, error } = await createClient().from('inventory_items').update({ status: 'lent', lent_to: to, lent_on: String(f.get('lent_on') ?? '') || todayKey() }).eq('id', item.id).select('id');
    setLoading(false);
    if (error) return toastError(describeDbError(error));
    if (wroteNoRows(lent)) return toastError(tr('errors.thatChangeWasNotSaved'));
    onSaved();
  }

  return (
    <Modal open title={tr('inventory.lendOutTitle', { name: item.name })} onClose={onClose}>
      <form onSubmit={onSubmit} className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label="To" required>{(id) => <Input id={id} name="lent_to" autoFocus placeholder={tr('inventory.theNguyensNextDoor')} />}</Field>
          <Field label={tr('inventory.since')}>{(id) => <Input id={id} name="lent_on" type="date" defaultValue={todayKey()} />}</Field>
        </div>
        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="ghost" onClick={onClose}>{tr('inventory.cancel')}</Button>
          <Button type="submit" loading={loading}><Handshake className="h-4 w-4" /> {tr('inventory.markAsLent')}</Button>
        </div>
      </form>
    </Modal>
  );
}
