'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Luggage, Plus, Trash2, Wand2, Sparkles } from 'lucide-react';
import { useApp } from '@/components/app/app-context';
import { useRealtimeQuery } from '@/lib/hooks/use-realtime-query';
import { createClient } from '@/lib/supabase/client';
import { describeDbError, wroteNoRows } from '@/lib/supabase/errors';
import { useToast } from '@/components/ui/toast';
import { useConfirm } from '@/components/ui/confirm';
import { Modal } from '@/components/ui/modal';
import { Input, Field, Select } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { ErrorState, LoadingBlock, EmptyState } from '@/components/ui/states';
import { Progress } from './shared';
import { PACK_CATEGORIES, lookup } from '@/lib/vacations/meta';
import { tripNights } from '@/lib/vacations/dates';
import { suggestPacking } from '@/lib/vacations/packing';
import { forecastDaysWithin } from '@/lib/vacations/weather';
import type { Tables, VacPackCategory } from '@/lib/database.types';
import { useTranslations } from '@/components/i18n/locale-provider';

type Trip = Tables<'vacations'>;
type List = Tables<'vacation_packing_lists'>;
type PackItem = Tables<'vacation_packing_items'>;
type Weather = Tables<'vacation_weather_snapshots'>;
type Activity = Tables<'vacation_activities'>;

const blank = () => ({ name: '', category: 'other' as VacPackCategory, quantity: '1' });

export function TripPacking({ vacationId }: { vacationId: string }) {
  const tr = useTranslations();
  const { familyId, userId, members } = useApp();
  const { success, error: toastError } = useToast();
  const askConfirm = useConfirm();
  const owner = useMemo(() => ({ familyId, userId, vacationId }), [familyId, userId, vacationId]);
  const currentOwner = useRef(owner);
  currentOwner.current = owner;
  const editorVersion = useRef(0);
  useEffect(() => () => { editorVersion.current += 1; }, []);

  const tripQuery = useRealtimeQuery<Trip>({ table: 'vacations', familyId, deps: [familyId, vacationId], fetcher: (sb) => sb.from('vacations').select('*').eq('id', vacationId) });
  const listsQuery = useRealtimeQuery<List>({ table: 'vacation_packing_lists', familyId, deps: [familyId, vacationId], fetcher: (sb) => sb.from('vacation_packing_lists').select('*').eq('family_id', familyId).eq('vacation_id', vacationId) });
  const itemsQuery = useRealtimeQuery<PackItem>({ table: 'vacation_packing_items', familyId, deps: [familyId, vacationId], fetcher: (sb) => sb.from('vacation_packing_items').select('*').eq('family_id', familyId).eq('vacation_id', vacationId) });
  const weatherQuery = useRealtimeQuery<Weather>({ table: 'vacation_weather_snapshots', familyId, deps: [familyId, vacationId], fetcher: (sb) => sb.from('vacation_weather_snapshots').select('*').eq('family_id', familyId).eq('vacation_id', vacationId) });
  const activitiesQuery = useRealtimeQuery<Activity>({ table: 'vacation_activities', familyId, deps: [familyId, vacationId], fetcher: (sb) => sb.from('vacation_activities').select('*').eq('family_id', familyId).eq('vacation_id', vacationId) });
  const currentReadback = useRef({ owner, lists: listsQuery.refresh, items: itemsQuery.refresh });
  currentReadback.current = { owner, lists: listsQuery.refresh, items: itemsQuery.refresh };
  function refreshConfirmed(kind: 'lists' | 'items') {
    const current = currentReadback.current;
    // A trip can be left and reopened while a dispatched write is pending.
    // Refresh only the matching current read scope; never another trip's data.
    if (current.owner.familyId === owner.familyId && current.owner.userId === owner.userId && current.owner.vacationId === owner.vacationId) {
      void current[kind]();
    }
  }
  const trip = tripQuery.data[0];
  const lists = listsQuery.data;
  const items = itemsQuery.data;
  const weather = weatherQuery.data;
  const activities = activitiesQuery.data;
  const readQueries = [tripQuery, listsQuery, itemsQuery, weatherQuery, activitiesQuery];
  const loading = readQueries.some((query) => query.loading);
  const readError = readQueries.some((query) => query.error);
  const refreshAll = () => { void Promise.all(readQueries.map((query) => query.refresh())); };

  const byCategory = useMemo(() => {
    const m = new Map<VacPackCategory, PackItem[]>();
    for (const it of items) { if (!m.has(it.category)) m.set(it.category, []); m.get(it.category)!.push(it); }
    for (const list of m.values()) list.sort((a, b) => Number(a.packed) - Number(b.packed) || a.name.localeCompare(b.name));
    return m;
  }, [items]);
  const packed = items.filter((i) => i.packed).length;
  const pct = items.length ? Math.round((packed / items.length) * 100) : 0;

  const [saving, setSaving] = useState(false);

  const [storedForm, setForm] = useState<ReturnType<typeof blank> | null>(null);
  const [formOwner, setFormOwner] = useState<typeof owner | null>(null);
  const form = formOwner === owner ? storedForm : null;
  const [busy, setBusy] = useState(false);

  function openEditor() {
    editorVersion.current += 1;
    setSaving(false);
    setFormOwner(owner);
    setForm(blank());
  }
  function closeEditor() {
    editorVersion.current += 1;
    setSaving(false);
    setFormOwner(null);
    setForm(null);
  }

  async function ensureMasterList(reportError = toastError): Promise<string | null> {
    const master = lists.find((l) => l.is_master);
    if (master) return master.id;
    // The screen may not have heard of a master list written a moment ago (by
    // this screen's last press, or another device): ask before writing another.
    const { data: found, error: findError } = await createClient().from('vacation_packing_lists').select('id')
      .eq('family_id', familyId).eq('vacation_id', vacationId).eq('is_master', true);
    if (findError) { reportError(describeDbError(findError)); return null; }
    if (!found?.length) {
      const { data, error } = await createClient().from('vacation_packing_lists').insert({ family_id: familyId, vacation_id: vacationId, name: 'Master list', is_master: true, created_by: userId }).select('id').single();
      if (error) { reportError(describeDbError(error)); return null; }
      return data.id;
    }
    return found[0].id;
  }

  // The packing tables are not in the realtime publication, so nothing tells
  // this screen about its own writes: each confirmed one re-reads what it
  // changed. Without that, a second Smart list press still saw no master list
  // and no items, and wrote a second "Master list" and every suggestion again;
  // a ticked box snapped back and the next tap wrote the same value; a removed
  // item stayed until a reload.
  async function generate() {
    setBusy(true);
    const listId = await ensureMasterList();
    if (!listId) { setBusy(false); return; }
    refreshConfirmed('lists');
    const nights = tripNights(trip?.start_date, trip?.end_date) ?? 5;
    // Only the forecast days inside the trip drive the packing hints.
    const inTrip = forecastDaysWithin(weather, trip?.start_date, trip?.end_date);
    const temps = inTrip.map((w) => w.temp_high_c).filter((t): t is number => t != null);
    const lows = inTrip.map((w) => w.temp_low_c).filter((t): t is number => t != null);
    const rainy = inTrip.some((w) => (w.precip_prob ?? 0) >= 50);
    const suggestions = suggestPacking({
      kind: trip?.kind ?? 'domestic', nights, isInternational: trip?.is_international ?? false,
      hasChildren: members.some((m) => m.role === 'child'), hasBaby: false,
      maxTempC: temps.length ? Math.max(...temps) : null, minTempC: lows.length ? Math.min(...lows) : null,
      rainy, activities: activities.map((a) => a.name),
    });
    // What is already packed, as the database has it now, not as this screen last heard.
    const { data: current, error: currentError } = await createClient().from('vacation_packing_items').select('name')
      .eq('family_id', familyId).eq('vacation_id', vacationId);
    if (currentError) { setBusy(false); return toastError(describeDbError(currentError)); }
    const existing = new Set([...items, ...(current ?? [])].map((i) => i.name.toLowerCase()));
    const toAdd = suggestions.filter((s) => !existing.has(s.name.toLowerCase()))
      .map((s) => ({ family_id: familyId, vacation_id: vacationId, list_id: listId, name: s.name, category: s.category, quantity: s.quantity, ai_suggested: true, created_by: userId }));
    if (toAdd.length === 0) { setBusy(false); return toastError(tr('tripPacking.yourListAlreadyCoversThe')); }
    const { data: added, error } = await createClient().from('vacation_packing_items').insert(toAdd).select('id');
    setBusy(false);
    if (error) return toastError(describeDbError(error));
    refreshConfirmed('items');
    if (wroteNoRows(added)) return toastError(tr('errors.thatChangeWasNotSaved'));
    success(tr('trips.addedSuggestedItems', { count: added?.length ?? toAdd.length }));
  }

  async function toggle(it: PackItem) {
    // Under RLS a refused row comes back with no error and zero rows, which this used to report as done. Audit C1-S9-84.
    const { data: updated, error } = await createClient().from('vacation_packing_items').update({ packed: !it.packed }).eq('id', it.id).select('id');
    if (error) toastError(describeDbError(error));
    else if (wroteNoRows(updated)) toastError(tr('errors.thatChangeWasNotSaved'));
    else refreshConfirmed('items');
  }
  async function add(e: React.FormEvent) {
    e.preventDefault();
    // A pending button AND a re-entrance guard. The guard is not redundant:
    // `disabled` covers the click, this covers the ENTER KEY, which submits the
    // form without touching the button at all.
    //
    // preventDefault() stays ABOVE it. Returning before it on the second submit
    // would hand the form to the browser's own native submission — a full page
    // navigation — which is worse than the double insert this exists to stop.
    const version = editorVersion.current;
    const isCurrent = () => editorVersion.current === version && currentOwner.current === owner;
    if (saving || !isCurrent()) return;
    setSaving(true);
    try {
      if (!form?.name.trim()) return;
      const listId = await ensureMasterList((message) => { if (isCurrent()) toastError(message); });
      // A confirmed master may be useful to the next editor, but a cancelled
      // editor must not start an item write after its master result arrives.
      if (listId) refreshConfirmed('lists');
      if (!listId || !isCurrent()) return;
      const { error } = await createClient().from('vacation_packing_items').insert({ family_id: familyId, vacation_id: vacationId, list_id: listId, name: form.name.trim(), category: form.category, quantity: parseInt(form.quantity) || 1, created_by: userId });
      // A dispatched write can finish after closing. Read its confirmed result
      // without closing, notifying, or clearing the saving state of a new editor.
      if (!error) refreshConfirmed('items');
      if (!isCurrent()) return;
      if (error) { toastError(describeDbError(error)); return; }
      success(tr('tripPacking.added'));
      closeEditor();
    } catch (cause) {
      if (isCurrent()) toastError(describeDbError(cause, tr('actions.couldNotSaveThatItem')));
    } finally {
      if (isCurrent()) setSaving(false);
    }
  }
  async function remove(it: PackItem) {
    if (!(await askConfirm({ title: tr('confirm.deleteNamed', { name: it.name }), body: tr('confirm.cannotBeUndone') }))) return;
    const { data: removed, error } = await createClient().from('vacation_packing_items').delete().eq('id', it.id).select('id');
    if (error) toastError(describeDbError(error));
    else if (wroteNoRows(removed)) toastError(tr('errors.thatChangeWasNotSaved'));
    else refreshConfirmed('items');
  }

  if (loading) return <LoadingBlock />;
  if (readError) return <ErrorState message={tr('tripPacking.couldNotLoadThePacking')} onRetry={refreshAll} />;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-lg font-semibold"><Luggage className="h-5 w-5 text-brand-text" /> {tr('tripPacking.packing')}</h2>
        <div className="flex gap-2">
          <Button size="sm" variant="secondary" onClick={generate} loading={busy}><Wand2 className="h-4 w-4" /> {tr('tripPacking.smartList')}</Button>
          <Button size="sm" onClick={openEditor}><Plus className="h-4 w-4" /> Add</Button>
        </div>
      </div>

      {items.length > 0 && (
        <div className="rounded-xl border border-border bg-surface/40 p-3">
          <div className="mb-1.5 flex items-center justify-between text-sm"><span className="font-medium">{tr('tripPacking.packed')} {packed} / {items.length}</span><span className="text-muted">{pct}%</span></div>
          <Progress pct={pct} tone={pct === 100 ? 'bg-emerald-500' : 'bg-brand'} />
        </div>
      )}

      {items.length === 0 ? (
        <EmptyState icon={Luggage} title={tr('tripPacking.nothingPackedYet')} description={tr('tripPacking.tapSmartListToAuto')} />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          {PACK_CATEGORIES.filter((c) => byCategory.has(c.value)).map((cat) => (
            <div key={cat.value} className="rounded-2xl border border-border bg-surface/40 p-4">
              <p className="mb-2 text-sm font-semibold">{cat.emoji} {cat.label}</p>
              <ul className="space-y-1">
                {byCategory.get(cat.value)!.map((it) => (
                  <li key={it.id} className="group flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={it.packed} onChange={() => toggle(it)} aria-labelledby={`packing-item-${it.id}`} className="h-4 w-4 rounded border-border" />
                    <span id={`packing-item-${it.id}`} className={it.packed ? 'flex-1 text-muted line-through' : 'flex-1'}>{it.name}{it.quantity > 1 ? ` ×${it.quantity}` : ''}</span>
                    {it.ai_suggested && <Sparkles className="h-3 w-3 text-brand-text/60" />}
                    <button aria-label={tr('a11y.delete')} onClick={() => remove(it)} className="text-muted opacity-100 transition hover:text-danger sm:opacity-0 sm:group-hover:opacity-100 focus-visible:opacity-100 coarse:opacity-100"><Trash2 className="h-3.5 w-3.5" /></button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}

      {form && (
        <Modal open onClose={closeEditor} title={tr('tripPacking.addPackingItem')}>
          <form onSubmit={add} className="space-y-3">
            <Field label={tr('tripPacking.item')} required>{(id) => <Input id={id} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />}</Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label={tr('tripPacking.category')}>{(id) => <Select id={id} value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value as VacPackCategory })}>{PACK_CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</Select>}</Field>
              <Field label={tr('tripPacking.quantity')}>{(id) => <Input id={id} type="number" min="1" value={form.quantity} onChange={(e) => setForm({ ...form, quantity: e.target.value })} />}</Field>
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="ghost" onClick={closeEditor}>{tr('tripPacking.cancel')}</Button>
              <Button type="submit" loading={saving}>Add</Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}

