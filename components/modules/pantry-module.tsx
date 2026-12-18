'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Package, Plus, Trash2, Edit2, AlertTriangle, Clock, ShoppingCart,
  PackageCheck, Minus, Boxes,
} from 'lucide-react';
import { useApp } from '@/components/app/app-context';
import { useRealtimeQuery } from '@/lib/hooks/use-realtime-query';
import { createClient } from '@/lib/supabase/client';
import { adjustPantryQuantityAction, removePantryItemAction, savePantryItemAction } from '@/app/(app)/dashboard/pantry/actions';
import { addGroceryItemsAction } from '@/app/(app)/dashboard/grocery/actions';
import { describeGroceryAdd, groceryAddWasNoOp } from '@/lib/groceries/add-summary';
import { describeDbError } from '@/lib/supabase/errors';
import { useToast } from '@/components/ui/toast';
import { useConfirm } from '@/components/ui/confirm';
import { PageHeader } from '@/components/app/page-header';
import { AiInsight } from '@/components/ai/ai-insight';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Modal } from '@/components/ui/modal';
import { Input, Field, Select, Textarea } from '@/components/ui/input';
import { SkeletonList, EmptyState, ErrorState } from '@/components/ui/states';
import { cn } from '@/lib/utils/cn';
import {
  PANTRY_LOCATIONS, locationMeta, expiryStatus, isLowStock, expiringSoon,
  lowStockItems, groupByLocation, pantrySummary, type PantryLocation,
} from '@/lib/pantry/logic';
import { dayKeyIn } from '@/lib/time/zoned';
import type { Tables } from '@/lib/database.types';
import { useTranslations } from '@/components/i18n/locale-provider';
import { groceryCategoryLabel } from '@/lib/i18n/grocery-category';

type PantryItem = Tables<'pantry_items'>;

const CATEGORIES = ['Produce', 'Dairy & Eggs', 'Meat & Seafood', 'Pantry', 'Frozen', 'Beverages', 'Household', 'Other'];

const TONE_CLASS: Record<string, string> = {
  danger: 'danger', warning: 'warning', caution: 'warning', success: 'success', neutral: 'neutral',
};

export function PantryModule() {
  const t = useTranslations();
  const { familyId, userId, family } = useApp();
  const { success, error: toastError } = useToast();
  const askConfirm = useConfirm();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<PantryItem | null>(null);

  const { data: items, loading, error, refresh } = useRealtimeQuery<PantryItem>({
    table: 'pantry_items', familyId, deps: [familyId],
    fetcher: (supabase) =>
      supabase.from('pantry_items').select('*').eq('family_id', familyId)
        .order('expires_at', { ascending: true, nullsFirst: false }).order('name'),
  });

  // The FAMILY's day, not this device's. A parent on a phone set to UTC, or
  // travelling, would otherwise be told food expires on a different day than
  // the server-rendered kitchen page says — same data, two answers.
  const todayKey = dayKeyIn(new Date(), family?.timezone || 'UTC');
  const summary = useMemo(() => pantrySummary(items, todayKey), [items, todayKey]);
  const expiring = useMemo(() => expiringSoon(items, 5, todayKey), [items, todayKey]);
  const low = useMemo(() => lowStockItems(items), [items]);
  const groups = useMemo(() => groupByLocation(items), [items]);

  async function adjustQty(item: PantryItem, delta: number) {
    // The DELTA, not a total computed here. `next` used to come from what this
    // page last rendered, so two people unpacking the shopping and each tapping
    // +1 both read the same number and both wrote the same number.
    //
    // A server action REJECTS when the request cannot be made at all (offline,
    // a dropped connection). Uncaught, the tap did nothing and said nothing.
    try {
      const res = await adjustPantryQuantityAction(item.id, delta);
      if (!res.ok) return toastError(res.error);
      void refresh();
    } catch (err) {
      toastError(describeDbError(err, t('actions.couldNotUpdateThatItem')));
    }
  }

  async function removeItem(item: PantryItem) {
    // One tap used to delete the row — its threshold, staple flag and notes
    // with it — and the trash can sits beside Edit. Ask first, naming the item.
    if (!(await askConfirm({ title: t('confirm.removeNamed', { name: item.name }), body: t('confirm.cannotBeUndone') }))) return;
    const supabase = createClient();
    try {
      const res = await removePantryItemAction(item.id);
      if (!res.ok) return toastError(res.error);
      success(t('pantryModule.removed'));
      void refresh();
    } catch (err) {
      toastError(describeDbError(err, t('actions.couldNotRemoveThatItem')));
    }
  }

  // Add a set of items to the family's grocery list.
  //
  // The find-the-list-or-create-one dance this used to do in the browser is
  // `ensureDefaultList`, which the service calls when no list id is given — the
  // exact fork the service layer exists to remove. Restocking is also where the
  // duplicate bites hardest: the low-stock items are the staples most likely to
  // be on the list already.
  async function addToGrocery(rows: PantryItem[]) {
    if (rows.length === 0) return;
    try {
      const result = await addGroceryItemsAction({
        items: rows.map((r) => ({
          name: r.name,
          quantity: r.unit ? `${r.low_threshold ?? 1} ${r.unit}` : null,
          category: r.category ?? 'Pantry',
        })),
      });
      if (!result.ok) return toastError(result.error);
      if (groceryAddWasNoOp(result)) return toastError(describeGroceryAdd(result));
      success(describeGroceryAdd(result));
    } catch (err) {
      toastError(describeDbError(err, t('actions.couldNotAddThoseItems')));
    }
  }

  if (loading) return <SkeletonList />;
  if (error) return <ErrorState message={error} onRetry={refresh} />;

  return (
    <div className="module-page">
      <PageHeader
        title={t('pantry.pantryInventory')}
        description="Track what's in your pantry, fridge, and freezer — never buy doubles or let food expire."
        action={<div className="flex items-center gap-2"><AiInsight kind="pantry" iconOnly /><Button onClick={() => { setEditing(null); setOpen(true); }}><Plus className="h-4 w-4" /> {t('pantry.addItem')}</Button></div>}
      />

      {/* Stats */}
      <div className="grid-stats">
        {[
          { label: t('pantryModule.stat.itemsTracked'), value: summary.total, icon: '📦', color: 'text-brand-text' },
          { label: t('pantryModule.stat.expiringSoon'), value: summary.expiringSoon, icon: '⏳', color: 'text-warning' },
          { label: t('pantryModule.stat.expired'), value: summary.expired, icon: '⚠️', color: 'text-danger' },
          { label: t('pantry.runningLow'), value: summary.lowStock, icon: '🛒', color: 'text-amber-400' },
        ].map((s) => (
          <div key={s.label} className="stat-card">
            <span className="text-2xl">{s.icon}</span>
            <div>
              <div className={cn('text-xl font-bold', s.color)}>{s.value}</div>
              <div className="text-[11px] text-muted">{s.label}</div>
            </div>
          </div>
        ))}
      </div>

      {/* Expiring soon alert */}
      {expiring.length > 0 && (
        <Card>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-base font-semibold">
              <Clock className="h-4 w-4 text-warning" /> {t('pantry.useItSoon')}
            </h2>
            <Button size="sm" variant="outline" onClick={() => addToGrocery(expiring)}>
              <ShoppingCart className="h-4 w-4" /> {t('pantry.restockAll')}
            </Button>
          </div>
          <ul className="space-y-2">
            {expiring.map((item) => {
              const st = expiryStatus(item.expires_at, todayKey);
              return (
                <li key={item.id} className="flex items-center gap-3 rounded-xl border border-border bg-surface/40 px-3 py-2.5">
                  <span className="text-lg">{locationMeta(item.location).emoji}</span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{item.name}</p>
                    <Badge tone={TONE_CLASS[st.tone] as 'warning'}>{st.label}</Badge>
                  </div>
                  <button onClick={() => removeItem(item)} className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-muted hover:bg-elevated hover:text-success" title={t('pantry.usedItUp')}>
                    <PackageCheck className="h-4 w-4" />
                  </button>
                </li>
              );
            })}
          </ul>
        </Card>
      )}

      {/* Running low */}
      {low.length > 0 && (
        <Card>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-base font-semibold">
              <AlertTriangle className="h-4 w-4 text-amber-400" /> {t('pantry.runningLow')}
            </h2>
            <Button size="sm" variant="outline" onClick={() => addToGrocery(low)}>
              <ShoppingCart className="h-4 w-4" /> {t('pantry.addAllToGroceryList')}
            </Button>
          </div>
          <div className="flex flex-wrap gap-2">
            {low.map((item) => (
              <span key={item.id} className="flex items-center gap-1.5 rounded-lg border border-amber-400/40 bg-amber-400/10 px-2.5 py-1 text-xs font-medium">
                {item.name} <span className="text-muted">· {Number(item.quantity)}{item.unit ? ` ${item.unit}` : ''}</span>
              </span>
            ))}
          </div>
        </Card>
      )}

      {/* Inventory by location */}
      {items.length === 0 ? (
        <EmptyState icon={Boxes} title={t('pantry.yourPantryIsEmpty')}
          description={t('pantryModule.addTheFoodAndHousehold')}
          action={<Button onClick={() => setOpen(true)}><Plus className="h-4 w-4" /> {t('pantry.addYourFirstItem')}</Button>} />
      ) : (
        groups.map(({ location, items: rows }) => (
          <Card key={location}>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="flex items-center gap-2 text-base font-semibold">
                <span>{locationMeta(location).emoji}</span> {locationMeta(location).label}
              </h2>
              <Badge tone="neutral">{rows.length}</Badge>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              {rows.map((item) => {
                const st = expiryStatus(item.expires_at, todayKey);
                const lowS = isLowStock(item);
                return (
                  <div key={item.id} className="flex items-center gap-3 rounded-xl border border-border bg-surface/40 px-3 py-2.5">
                    <Package className="h-4 w-4 shrink-0 text-brand-text" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">
                        {item.name}
                        {item.is_staple && <span className="ml-1.5 text-[10px] text-muted">staple</span>}
                      </p>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                        {item.category && <span className="text-[11px] text-muted">{groceryCategoryLabel(t, item.category)}</span>}
                        {item.expires_at && <Badge tone={TONE_CLASS[st.tone] as 'neutral'}>{st.label}</Badge>}
                        {lowS && <Badge tone="warning">Low</Badge>}
                      </div>
                    </div>
                    <div className="flex items-center gap-1">
                      <button onClick={() => adjustQty(item, -1)} className="rounded-md p-1 text-muted hover:bg-elevated hover:text-fg" aria-label={t('pantry.decrease')}><Minus className="h-3.5 w-3.5" /></button>
                      <span className="w-10 text-center text-sm font-semibold tabular-nums">{Number(item.quantity)}{item.unit ? <span className="text-[10px] text-muted"> {item.unit}</span> : ''}</span>
                      <button onClick={() => adjustQty(item, 1)} className="rounded-md p-1 text-muted hover:bg-elevated hover:text-fg" aria-label={t('pantry.increase')}><Plus className="h-3.5 w-3.5" /></button>
                    </div>
                    <button onClick={() => { setEditing(item); setOpen(true); }} className="rounded-lg p-1.5 text-muted hover:text-brand-text" aria-label={t('pantry.edit')}><Edit2 className="h-3.5 w-3.5" /></button>
                    <button onClick={() => removeItem(item)} className="rounded-lg p-1.5 text-muted hover:text-danger" aria-label={t('pantry.remove')}><Trash2 className="h-3.5 w-3.5" /></button>
                  </div>
                );
              })}
            </div>
          </Card>
        ))
      )}

      {open && (
        <PantryItemModal
          item={editing} familyId={familyId} userId={userId}
          onClose={() => { setOpen(false); setEditing(null); }}
          onSaved={() => { void refresh(); }}
        />
      )}
    </div>
  );
}

function PantryItemModal({ item, familyId, userId, onClose, onSaved }: {
  item: PantryItem | null; familyId: string; userId: string; onClose: () => void; onSaved: () => void;
}) {
  const t = useTranslations();
  const { success, error: toastError } = useToast();
  const [loading, setLoading] = useState(false);
  const [isStaple, setIsStaple] = useState(item?.is_staple ?? false);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  function close() {
    // Closing is synchronous: a settling save cannot affect a later editor,
    // even before this instance's effect cleanup has run.
    active.current = false;
    onClose();
  }

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const name = String(form.get('name') ?? '').trim();
    if (!name) return toastError(t('pantryModule.nameIsRequired'));
    const payload = {
      name,
      category: String(form.get('category') ?? '').trim() || null,
      location: String(form.get('location') ?? 'pantry') as PantryLocation,
      quantity: Number(form.get('quantity') ?? 1),
      unit: String(form.get('unit') ?? '').trim() || null,
      low_threshold: form.get('low_threshold') ? Number(form.get('low_threshold')) : null,
      expires_at: String(form.get('expires_at') ?? '') || null,
      is_staple: isStaple,
      notes: String(form.get('notes') ?? '').trim() || null,
    };
    setLoading(true);
    // The count (with its unit — "2 kg" is one figure) goes only when this form
    // changed it. The editor opened on a snapshot; sending that quantity back
    // with a new best-by date undid a partner's +1 or a put-away that landed
    // while the form was open.
    const countChanged = !item || payload.quantity !== Number(item.quantity) || payload.unit !== (item.unit?.trim() || null);
    // `savePantryItem`, not `pantryAdjust`: the latter carries only quantity,
    // unit, location and expiry, so it would drop the category, threshold,
    // staple flag and notes this form sets.
    try {
      const res = await savePantryItemAction(item?.id ?? null, {
        name: payload.name,
        category: payload.category,
        location: payload.location,
        ...(countChanged ? { quantity: payload.quantity, unit: payload.unit } : {}),
        lowThreshold: payload.low_threshold,
        expiresAt: payload.expires_at,
        isStaple: payload.is_staple,
        notes: payload.notes,
      });
      if (!res.ok) {
        if (active.current) toastError(res.error);
        return;
      }
      if (active.current) {
        success(item ? 'Updated' : 'Item added');
        close();
      }
      // The submitted save may still commit after closing. Always refresh
      // that result, while only its own active instance may close the editor.
      onSaved();
    } catch (err) {
      if (active.current) toastError(describeDbError(err, t('actions.couldNotSaveThatItem')));
    } finally {
      if (active.current) setLoading(false);
    }
  }

  return (
    <Modal open onClose={close} title={item ? t('dialogTitle.editItem') : t('dialogTitle.addPantryItem')}>
      <form onSubmit={onSubmit} className="space-y-4">
        <Field label={t('pantry.itemName')} required>
          {(id) => <Input id={id} name="name" defaultValue={item?.name ?? ''} placeholder={t('pantry.oliveOilEggsPaperTowels')} autoFocus />}
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('pantry.location')}>
            {(id) => (
              <Select id={id} name="location" defaultValue={item?.location ?? 'pantry'}>
                {PANTRY_LOCATIONS.map((l) => <option key={l.id} value={l.id}>{l.emoji} {l.label}</option>)}
              </Select>
            )}
          </Field>
          <Field label={t('pantry.category')}>
            {(id) => (
              <Select id={id} name="category" defaultValue={item?.category ?? 'Pantry'}>
                {CATEGORIES.map((c) => <option key={c} value={c}>{groceryCategoryLabel(t, c)}</option>)}
              </Select>
            )}
          </Field>
        </div>
        <div className="grid grid-cols-3 gap-3">
          <Field label={t('pantry.quantity')}>{(id) => <Input id={id} name="quantity" type="number" inputMode="decimal" min={0} step="any" defaultValue={item?.quantity ?? 1} />}</Field>
          <Field label={t('pantry.unit')}>{(id) => <Input id={id} name="unit" defaultValue={item?.unit ?? ''} placeholder={t('pantry.cansLbs')} />}</Field>
          <Field label={t('pantry.lowAt')} hint={t('pantryModule.restockThreshold')}>{(id) => <Input id={id} name="low_threshold" type="number" inputMode="decimal" min={0} step="any" defaultValue={item?.low_threshold ?? ''} placeholder="1" />}</Field>
        </div>
        <Field label={t('pantry.expirationDate')} hint={t('pantryModule.leaveBlankForNonPerishables')}>
          {(id) => <Input id={id} name="expires_at" type="date" defaultValue={item?.expires_at ?? ''} />}
        </Field>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={isStaple} onChange={(e) => setIsStaple(e.target.checked)} className="h-4 w-4 rounded border-border" />
          {t('pantry.stapleAlwaysKeepThisStocked')}
        </label>
        <Field label={t('pantry.notes')}>{(id) => <Textarea id={id} name="notes" defaultValue={item?.notes ?? ''} placeholder={t('pantry.brandWhereToBuy')} className="min-h-[50px]" />}</Field>
        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="ghost" onClick={close}>{t('pantry.cancel')}</Button>
          <Button type="submit" loading={loading}>{item ? 'Save' : 'Add item'}</Button>
        </div>
      </form>
    </Modal>
  );
}
