'use client';

import { useMemo, useState } from 'react';
import { CalendarRange, Plus, Trash2, Pencil, AlertTriangle, Wand2 } from 'lucide-react';
import { useApp } from '@/components/app/app-context';
import { useRealtimeQuery } from '@/lib/hooks/use-realtime-query';
import { createClient } from '@/lib/supabase/client';
import { describeDbError, wroteNoRows } from '@/lib/supabase/errors';
import { useToast } from '@/components/ui/toast';
import { useConfirm } from '@/components/ui/confirm';
import { Modal } from '@/components/ui/modal';
import { Input, Textarea, Field, Select } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { ErrorState, LoadingBlock, EmptyState } from '@/components/ui/states';
import { useFormat } from '@/components/i18n/use-format';
import { ITEM_KINDS, DAY_PARTS, dollars as dollarsIn, lookup } from '@/lib/vacations/meta';
import { dateRange } from '@/lib/vacations/dates';
import { detectConflicts, type ItemLike } from '@/lib/vacations/conflicts';
import type { Tables } from '@/lib/database.types';
import { useLocale, useTranslations } from '@/components/i18n/locale-provider';

type Trip = Tables<'vacations'>;
type Day = Tables<'vacation_itinerary_days'>;
type Item = Tables<'vacation_itinerary_items'>;

const blankItem = (day_id: string, day_part: string) => ({ id: '', day_id, day_part, kind: 'activity', title: '', location: '', start_time: '', end_time: '', cost: '', booked: false, notes: '' });

export function TripItinerary({ vacationId }: { vacationId: string }) {
  const { fmtDate } = useFormat();
  const t = useTranslations();
  const locale = useLocale();
  // Money follows the reader; the currency stays the money's own.
  const dollars = (cents: number | null | undefined) => dollarsIn(cents, locale.code);
  const { familyId, userId, members } = useApp();
  const { success, error: toastError } = useToast();
  const askConfirm = useConfirm();

  const tripQuery = useRealtimeQuery<Trip>({
    table: 'vacations', familyId, deps: [familyId, vacationId],
    fetcher: (sb) => sb.from('vacations').select('*').eq('id', vacationId),
  });
  const trip = tripQuery.data[0];

  const daysQuery = useRealtimeQuery<Day>({
    table: 'vacation_itinerary_days', familyId, deps: [familyId, vacationId],
    fetcher: (sb) => sb.from('vacation_itinerary_days').select('*').eq('family_id', familyId).eq('vacation_id', vacationId),
  });
  const itemsQuery = useRealtimeQuery<Item>({
    table: 'vacation_itinerary_items', familyId, deps: [familyId, vacationId],
    fetcher: (sb) => sb.from('vacation_itinerary_items').select('*').eq('family_id', familyId).eq('vacation_id', vacationId),
  });
  const days = daysQuery.data;
  const items = itemsQuery.data;
  const readQueries = [tripQuery, daysQuery, itemsQuery];
  const loading = readQueries.some((query) => query.loading);
  const readError = readQueries.some((query) => query.error);
  const refreshAll = () => { void Promise.all(readQueries.map((query) => query.refresh())); };

  const sortedDays = useMemo(() => [...days].sort((a, b) => a.day_date.localeCompare(b.day_date)), [days]);
  const dayById = useMemo(() => new Map(days.map((d) => [d.id, d])), [days]);
  const itemsByDayPart = useMemo(() => {
    const m = new Map<string, Item[]>();
    for (const it of items) {
      const key = `${it.day_id}:${it.day_part}`;
      if (!m.has(key)) m.set(key, []);
      m.get(key)!.push(it);
    }
    for (const list of m.values()) list.sort((a, b) => (a.start_time ?? '~').localeCompare(b.start_time ?? '~') || a.sort_order - b.sort_order);
    return m;
  }, [items]);

  const hasYoungChildren = members.some((m) => m.role === 'child');
  const conflicts = useMemo(() => detectConflicts(
    items.map((it): ItemLike => ({ id: it.id, day_id: it.day_id, day_date: it.day_id ? dayById.get(it.day_id)?.day_date ?? null : null, kind: it.kind, day_part: it.day_part, title: it.title, start_time: it.start_time, end_time: it.end_time })),
    { hasYoungChildren },
  ), [items, dayById, hasYoungChildren]);

  const [saving, setSaving] = useState(false);

  const [form, setForm] = useState<ReturnType<typeof blankItem> | null>(null);
  const [busy, setBusy] = useState(false);
  // One day added by hand: a trip with no dates yet, or a day past them. The
  // date starts on the day after the last one, or the trip's first day.
  const [newDay, setNewDay] = useState<string | null>(null);
  const [addingDay, setAddingDay] = useState(false);
  function openAddDay() {
    const last = sortedDays[sortedDays.length - 1]?.day_date;
    setNewDay(last ? new Date(Date.parse(`${last}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10) : trip?.start_date ?? '');
  }

  async function addDay(e: React.FormEvent) {
    e.preventDefault();
    if (addingDay) return;
    setAddingDay(true);
    try {
      if (!newDay) return;
      if (days.some((d) => d.day_date === newDay)) return toastError(t('tripItinerary.dayAlreadyOnItinerary'));
      const { data: added, error } = await createClient().from('vacation_itinerary_days')
        .insert({ family_id: familyId, vacation_id: vacationId, day_date: newDay, created_by: userId }).select('id');
      if (error) return toastError(describeDbError(error));
      if (wroteNoRows(added)) return toastError(t('errors.thatChangeWasNotSaved'));
      success(t('tripItinerary.dayAdded'));
      setNewDay(null);
      void daysQuery.refresh();
    } finally {
      setAddingDay(false);
    }
  }

  async function generateDays() {
    if (!trip?.start_date || !trip?.end_date) return toastError(t('tripItinerary.setTripStartAndEnd'));
    setBusy(true);
    const range = dateRange(trip.start_date, trip.end_date);
    const existing = new Set(days.map((d) => d.day_date));
    const toAdd = range.filter((d) => !existing.has(d)).map((d) => ({ family_id: familyId, vacation_id: vacationId, day_date: d, created_by: userId }));
    if (toAdd.length === 0) { setBusy(false); return toastError(t('tripItinerary.allDaysAlreadyExist')); }
    const { error } = await createClient().from('vacation_itinerary_days').insert(toAdd);
    setBusy(false);
    if (error) toastError(describeDbError(error));
    else {
      success(t('trips.addedDays', { count: toAdd.length }));
      // `vacation_*` tables are not realtime-published; re-read what changed.
      void daysQuery.refresh();
    }
  }

  async function saveItem(e: React.FormEvent) {
    e.preventDefault();
    // A pending button AND a re-entrance guard. The guard is not redundant:
    // `disabled` covers the click, this covers the ENTER KEY, which submits the
    // form without touching the button at all.
    //
    // preventDefault() stays ABOVE it. Returning before it on the second submit
    // would hand the form to the browser's own native submission — a full page
    // navigation — which is worse than the double insert this exists to stop.
    if (saving) return;
    setSaving(true);
    try {
      if (!form?.title.trim()) return toastError(t('tripItinerary.titleRequired'));
      const row = {
        day_id: form.day_id || null, kind: form.kind as Item['kind'], day_part: form.day_part as Item['day_part'],
        title: form.title.trim(), location: form.location.trim() || null,
        start_time: form.start_time || null, end_time: form.end_time || null,
        cost_cents: form.cost ? Math.round(parseFloat(form.cost) * 100) : null,
        booked: form.booked, notes: form.notes.trim() || null,
      };
      // Under RLS a refused row comes back with no error and zero rows, which this used to report as done. Audit C1-S9-84.
      const { data: saved, error } = form.id
        ? await createClient().from('vacation_itinerary_items').update(row).eq('id', form.id).select('id')
        : await createClient().from('vacation_itinerary_items').insert({ ...row, family_id: familyId, vacation_id: vacationId, created_by: userId }).select('id');
      if (error) return toastError(describeDbError(error));
      if (wroteNoRows(saved)) return toastError(t('errors.thatChangeWasNotSaved'));
      success(form.id ? 'Saved' : 'Added');
      setForm(null);
      void itemsQuery.refresh();
    } finally {
      setSaving(false);
    }
  }

  async function removeItem(it: Item) {
    // The app's own dialog, naming the plan — not the browser's confirm().
    if (!(await askConfirm({ title: t('confirm.deleteNamed', { name: it.title }), body: t('confirm.cannotBeUndone') }))) return;
    const { data: removed, error } = await createClient().from('vacation_itinerary_items').delete().eq('id', it.id).select('id');
    if (error) toastError(describeDbError(error));
    else if (wroteNoRows(removed)) toastError(t('errors.thatChangeWasNotSaved'));
    else void itemsQuery.refresh();
  }

  function editItem(it: Item) {
    setForm({ id: it.id, day_id: it.day_id ?? '', day_part: it.day_part, kind: it.kind, title: it.title, location: it.location ?? '', start_time: it.start_time?.slice(0, 5) ?? '', end_time: it.end_time?.slice(0, 5) ?? '', cost: it.cost_cents != null ? String(it.cost_cents / 100) : '', booked: it.booked, notes: it.notes ?? '' });
  }

  if (loading) return <LoadingBlock />;
  if (readError) return <ErrorState message={t('tripItinerary.couldNotLoadThisItinerary')} onRetry={refreshAll} />;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-lg font-semibold"><CalendarRange className="h-5 w-5 text-brand-text" /> {t('tripItinerary.dailyItinerary')}</h2>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" onClick={openAddDay}><Plus className="h-4 w-4" /> {t('tripItinerary.addDay')}</Button>
          <Button size="sm" variant="secondary" onClick={generateDays} loading={busy}><Wand2 className="h-4 w-4" /> {t('tripItinerary.buildDaysFromDates')}</Button>
        </div>
      </div>

      {conflicts.length > 0 && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3">
          <p className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-amber-300"><AlertTriangle className="h-3.5 w-3.5" /> {conflicts.length} {t('tripItinerary.potentialConflict')}{conflicts.length > 1 ? 's' : ''}</p>
          <ul className="space-y-1 text-sm">
            {conflicts.slice(0, 5).map((c) => <li key={c.id}><span className="font-medium">{c.title}:</span> <span className="text-muted">{c.detail}</span></li>)}
          </ul>
        </div>
      )}

      {sortedDays.length === 0 ? (
        <EmptyState icon={CalendarRange} title={t('tripItinerary.noDaysPlannedYet')} description={t('tripItinerary.setTripDatesThenClick')} />
      ) : (
        <div className="space-y-4">
          {sortedDays.map((day, i) => (
            <div key={day.id} className="rounded-2xl border border-border bg-surface/40 p-4">
              <div className="mb-3 flex items-center justify-between">
                <h3 className="font-semibold">Day {i + 1} · {fmtDate(day.day_date)}</h3>
              </div>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {DAY_PARTS.map((part) => {
                  const list = itemsByDayPart.get(`${day.id}:${part.value}`) ?? [];
                  return (
                    <div key={part.value} className="rounded-xl border border-border/60 bg-elevated/30 p-2">
                      <div className="mb-1.5 flex items-center justify-between">
                        <p className="text-xs font-semibold text-muted">{part.emoji} {part.label}</p>
                        <button aria-label={t('a11y.add')} onClick={() => setForm(blankItem(day.id, part.value))} className="rounded p-0.5 text-muted hover:text-brand-text"><Plus className="h-3.5 w-3.5" /></button>
                      </div>
                      <ul className="space-y-1.5">
                        {list.map((it) => (
                          <li key={it.id} className="group rounded-lg bg-surface/60 p-2 text-sm">
                            <div className="flex items-start justify-between gap-1">
                              <span className="flex-1">{lookup(ITEM_KINDS, it.kind).emoji} {it.title}</span>
                              {/* Always shown: hidden-until-hover left a touch screen and a keyboard with no way to edit or delete. */}
                              <span className="flex shrink-0 gap-0.5">
                                <button aria-label={t('a11y.edit')} onClick={() => editItem(it)} className="text-muted hover:text-fg"><Pencil className="h-3 w-3" /></button>
                                <button aria-label={t('a11y.delete')} onClick={() => removeItem(it)} className="text-muted hover:text-danger"><Trash2 className="h-3 w-3" /></button>
                              </span>
                            </div>
                            {(it.start_time || it.location || it.cost_cents != null) && (
                              <p className="mt-0.5 text-[11px] text-muted">{[it.start_time?.slice(0, 5), it.location, it.cost_cents != null && dollars(it.cost_cents)].filter(Boolean).join(' · ')}</p>
                            )}
                          </li>
                        ))}
                        {list.length === 0 && <li className="py-1 text-center text-[11px] text-muted">—</li>}
                      </ul>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}

      {newDay !== null && (
        <Modal open onClose={() => setNewDay(null)} title={t('tripItinerary.addDay')}>
          <form onSubmit={addDay} className="space-y-3">
            <Field label={t('tripItinerary.date')} required>{(id) => <Input id={id} type="date" value={newDay} onChange={(e) => setNewDay(e.target.value)} required />}</Field>
            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="ghost" onClick={() => setNewDay(null)}>{t('tripItinerary.cancel')}</Button>
              <Button type="submit" loading={addingDay} disabled={!newDay}>{t('tripItinerary.addDay')}</Button>
            </div>
          </form>
        </Modal>
      )}

      {form && (
        <Modal open onClose={() => setForm(null)} title={form.id ? t('dialogTitle.editItem') : t('dialogTitle.addItineraryItem')}>
          <form onSubmit={saveItem} className="space-y-3">
            <Field label={t('tripItinerary.title')} required>{(id) => <Input id={id} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder={t('tripItinerary.magicKingdom')} required />}</Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('tripItinerary.type')}>{(id) => <Select id={id} value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>{ITEM_KINDS.map((k) => <option key={k.value} value={k.value}>{k.emoji} {k.label}</option>)}</Select>}</Field>
              <Field label={t('tripItinerary.timeOfDay')}>{(id) => <Select id={id} value={form.day_part} onChange={(e) => setForm({ ...form, day_part: e.target.value })}>{DAY_PARTS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}</Select>}</Field>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('tripItinerary.startTime')}>{(id) => <Input id={id} type="time" value={form.start_time} onChange={(e) => setForm({ ...form, start_time: e.target.value })} />}</Field>
              <Field label={t('tripItinerary.endTime')}>{(id) => <Input id={id} type="time" value={form.end_time} onChange={(e) => setForm({ ...form, end_time: e.target.value })} />}</Field>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('tripItinerary.location')}>{(id) => <Input id={id} value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} />}</Field>
              <Field label={t('tripItinerary.cost')}>{(id) => <Input id={id} type="number" inputMode="decimal" step="0.01" value={form.cost} onChange={(e) => setForm({ ...form, cost: e.target.value })} />}</Field>
            </div>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.booked} onChange={(e) => setForm({ ...form, booked: e.target.checked })} className="h-4 w-4 rounded border-border" /> {t('tripItinerary.booked')}</label>
            <Field label={t('tripItinerary.notes')}>{(id) => <Textarea id={id} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} rows={2} />}</Field>
            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="ghost" onClick={() => setForm(null)}>{t('tripItinerary.cancel')}</Button>
              <Button type="submit" loading={saving}>{form.id ? 'Save' : 'Add'}</Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}

