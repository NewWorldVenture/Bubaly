'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  Car, Plus, Pencil, Trash2, MapPin, Clock, AlertTriangle, Users,
  CheckCircle2, UserX,
} from 'lucide-react';
import { useApp } from '@/components/app/app-context';
import { useRealtimeQuery } from '@/lib/hooks/use-realtime-query';
import { createClient } from '@/lib/supabase/client';
import { describeDbError, wroteNoRows } from '@/lib/supabase/errors';
import { isManager } from '@/lib/constants/roles';
import { useToast } from '@/components/ui/toast';
import { Modal } from '@/components/ui/modal';
import { Input, Textarea, Field, Select } from '@/components/ui/input';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { SkeletonList, ErrorState, EmptyState } from '@/components/ui/states';
import { PageHeader } from '@/components/app/page-header';
import { AiInsight } from '@/components/ai/ai-insight';
import { cn } from '@/lib/utils/cn';
import {
  groupByDate, assessDriverSchedule, upcomingRides, needsDriverCount, shortTime, activeDriverId,
  RIDE_STATUS_LABELS, type RideLike,
} from '@/lib/rides/schedule';
import type { Tables, RideStatus } from '@/lib/database.types';
import { useTranslations } from '@/components/i18n/locale-provider';
import { useFamilyClock, useFormat } from '@/components/i18n/use-format';
import { readAllAsQuery } from '@/lib/supabase/read-all';
import { useConfirm } from '@/components/ui/confirm';

type Ride = Tables<'rides'>;

const STATUS_STYLES: Record<RideStatus, string> = {
  planned: 'text-slate-300 bg-slate-500/10 border-slate-500/30',
  confirmed: 'text-emerald-300 bg-emerald-500/10 border-emerald-500/30',
  completed: 'text-blue-300 bg-blue-500/10 border-blue-500/30',
  cancelled: 'text-rose-300 bg-rose-500/10 border-rose-500/30 line-through',
};

// ride_date is filled from the FAMILY's today when the form opens (TIME-003).
const blankRide = {
  id: '', title: '', ride_date: '', pickup_time: '', dropoff_time: '',
  pickup_location: '', dropoff_location: '', driver_id: '', rider_ids: [] as string[],
  status: 'planned' as RideStatus, notes: '',
};

export function RidesModule() {
  const format = useFormat();
  const clock = useFamilyClock();
  const tr = useTranslations();
  const askConfirm = useConfirm();
  const t = useTranslations();
  const { familyId, userId, members, role } = useApp();
  const { success, error: toastError } = useToast();
  const canEdit = isManager(role);

  const [showPast, setShowPast] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState(() => ({ ...blankRide, ride_date: clock.todayKey() }));
  const [saving, setSaving] = useState(false);

  // Every ride, page by page. One unbounded select is capped at db-max-rows
  // (1,000) and returns the OLDEST rides first, so a family past that saw an
  // empty Upcoming list and never saw a ride it had just added. readAll pages
  // through and reports a read past its ceiling as an error, not a prefix.
  const { data: rides, loading, error, refresh } = useRealtimeQuery<Ride>({
    table: 'rides', familyId, deps: [familyId],
    fetcher: (sb) => readAllAsQuery<Ride>((from, to) => sb.from('rides').select('*').eq('family_id', familyId)
      .order('ride_date').order('pickup_time', { nullsFirst: false }).order('id').range(from, to), { max: 20_000 }),
  });

  // A ride's driver the app's roster does not list is either a member who has
  // been removed (a soft delete: is_active = false) or one who joined after the
  // roster was loaded (`family_members` is not realtime-published, so the roster
  // is the shell's snapshot). Only the database can tell them apart, so those
  // drivers alone are read. A driver confirmed inactive has no ride to drive
  // (activeDriverId): the ride counts among those needing one, its card says
  // Unassigned, and Edit offers it as needing a driver instead of saving the
  // removed member back. One who is active keeps the ride, named from that read.
  // Until the read answers, or if it fails, the stored driver stands.
  const rosterIds = useMemo(() => new Set(members.map((m) => m.id)), [members]);
  const [driverRecords, setDriverRecords] = useState<ReadonlyMap<string, { active: boolean; name: string }>>(() => new Map());
  const unknownDriverIds = useMemo(() => [...new Set((rides ?? [])
    .map((r) => r.driver_id)
    .filter((id): id is string => !!id && !rosterIds.has(id)))].sort(), [rides, rosterIds]);
  const unknownKey = unknownDriverIds.join(',');
  useEffect(() => {
    const missing = unknownKey ? unknownKey.split(',').filter((id) => !driverRecords.has(id)) : [];
    if (!familyId || missing.length === 0) return;
    let live = true;
    void createClient().from('family_members').select('id, display_name, is_active')
      .eq('family_id', familyId).in('id', missing)
      .then(({ data, error: readError }) => {
        if (!live || readError || !data) return;
        setDriverRecords((current) => {
          const next = new Map(current);
          for (const m of data as Array<{ id: string; display_name: string; is_active: boolean }>) {
            next.set(m.id, { active: m.is_active, name: m.display_name });
          }
          return next;
        });
      });
    return () => { live = false; };
  }, [familyId, unknownKey, driverRecords]);
  const removedIds = useMemo(() => new Set([...driverRecords].filter(([, m]) => !m.active).map(([id]) => id)), [driverRecords]);
  const memberName = (id: string | null) => members.find((m) => m.id === id)?.display_name
    ?? (id ? driverRecords.get(id)?.name : undefined) ?? null;

  const rideLikes = useMemo<RideLike[]>(() =>
    (rides ?? []).map((r) => ({
      id: r.id, title: r.title, ride_date: r.ride_date, pickup_time: r.pickup_time,
      dropoff_time: r.dropoff_time,
      driver_id: activeDriverId(r.driver_id, removedIds), rider_ids: r.rider_ids, status: r.status,
    })), [rides, removedIds]);

  // The FAMILY's today (TIME-003): which rides are upcoming, and a new ride's
  // default date, follow the family's calendar, not the phone's.
  const tk = clock.todayKey();
  const upcoming = useMemo(() => upcomingRides(rides ?? [], tk), [rides, tk]);
  const visibleRideLikes = useMemo(() => showPast ? rideLikes : upcomingRides(rideLikes, tk), [showPast, rideLikes, tk]);
  const timing = useMemo(() => assessDriverSchedule(visibleRideLikes), [visibleRideLikes]);
  const conflicts = timing.conflicts;
  const needsDriver = needsDriverCount(visibleRideLikes);

  const grouped = useMemo(
    () => groupByDate((showPast ? (rides ?? []) : upcoming) as RideLike[]),
    [showPast, rides, upcoming],
  );
  const rideById = useMemo(() => new Map((rides ?? []).map((r) => [r.id, r])), [rides]);

  function openNew() { setForm({ ...blankRide, ride_date: tk }); setModalOpen(true); }
  function openEdit(r: Ride) {
    setForm({
      id: r.id, title: r.title, ride_date: r.ride_date,
      pickup_time: r.pickup_time ? shortTime(r.pickup_time) : '',
      dropoff_time: r.dropoff_time ? shortTime(r.dropoff_time) : '',
      pickup_location: r.pickup_location ?? '', dropoff_location: r.dropoff_location ?? '',
      driver_id: activeDriverId(r.driver_id, removedIds) ?? '', rider_ids: r.rider_ids ?? [], status: r.status, notes: r.notes ?? '',
    });
    setModalOpen(true);
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!form.title.trim()) { toastError(tr('ridesModule.titleIsRequired')); return; }
    // The date box can be emptied. A blank date is not a day the database can
    // store, and its refusal reads as "something went wrong": say what is missing.
    if (!form.ride_date) { toastError(tr('ridesModule.dateIsRequired')); return; }
    setSaving(true);
    const sb = createClient();
    const fields = {
      title: form.title.trim(),
      ride_date: form.ride_date,
      pickup_time: form.pickup_time || null,
      dropoff_time: form.dropoff_time || null,
      pickup_location: form.pickup_location.trim() || null,
      dropoff_location: form.dropoff_location.trim() || null,
      driver_id: form.driver_id || null,
      rider_ids: form.rider_ids,
      status: form.status,
      notes: form.notes.trim() || null,
    };
    // A restrictive RLS policy FILTERS an update/delete rather than raising, so
    // a refused write returns zero rows and no error. `.select('id')` is what
    // makes the difference visible — without it `data` is null either way.
    const { data: rows, error: err } = form.id
      ? await sb.from('rides').update(fields).eq('id', form.id).eq('family_id', familyId).select('id')
      : await sb.from('rides').insert({ ...fields, family_id: familyId, created_by: userId }).select('id');
    if (err) { setSaving(false); toastError(describeDbError(err)); return; }
    if (wroteNoRows(rows)) { setSaving(false); toastError(tr('errors.thatChangeWasNotSaved')); return; }
    // `rides` is not in the realtime publication, so nothing re-reads the list
    // for us: without this the saved ride is not on screen. The button stays
    // busy until it is, so a second press cannot add the ride twice.
    await refresh();
    setSaving(false);
    success(form.id ? 'Ride updated' : 'Ride added');
    setModalOpen(false);
  }

  async function remove(r: Ride) {
    if (!(await askConfirm({ title: tr('confirm.deleteNamed', { name: r.title }), body: tr('confirm.cannotBeUndone') }))) return;
    const sb = createClient();
    const { data: rows, error: err } = await sb.from('rides').delete().eq('id', r.id).eq('family_id', familyId).select('id');
    if (err) { toastError(describeDbError(err)); return; }
    if (wroteNoRows(rows)) { toastError(tr('errors.thatChangeWasNotSaved')); return; }
    await refresh();
    success(tr('ridesModule.rideDeleted'));
  }

  async function setStatus(r: Ride, status: RideStatus) {
    const sb = createClient();
    const { data: rows, error: err } = await sb.from('rides').update({ status }).eq('id', r.id).eq('family_id', familyId).select('id');
    if (err) { toastError(describeDbError(err)); return; }
    if (wroteNoRows(rows)) { toastError(tr('errors.thatChangeWasNotSaved')); return; }
    // The completed ride leaves Upcoming; that is the only sign the tap worked.
    await refresh();
  }

  function toggleRider(id: string) {
    setForm((f) => ({ ...f, rider_ids: f.rider_ids.includes(id) ? f.rider_ids.filter((x) => x !== id) : [...f.rider_ids, id] }));
  }

  // A ride day is a DATE, rendered as written (TIME-003).
  const fmtDay = (key: string) => format.fmtDate(key, 'EEEE, MMM d');

  if (loading) return <SkeletonList count={5} />;
  if (error) return <ErrorState message={typeof error === 'string' ? error : 'Failed to load rides'} />;

  return (
    <div>
      <PageHeader
        title={t('rides.ridesCarpool')}
        description={tr('ridesModule.coordinateWhoSDrivingWhom')}
        action={
          <div className="flex items-center gap-2">
            <AiInsight kind="rides" iconOnly />
            {canEdit && <Button onClick={openNew} className="gap-1.5"><Plus className="h-4 w-4" /> {t('rides.addRide')}</Button>}
          </div>
        }
      />

      {/* Alerts */}
      {(conflicts.size > 0 || timing.incompleteTiming.size > 0 || needsDriver > 0) && (
        <div className="flex flex-wrap gap-3 mb-5">
          {conflicts.size > 0 && (
            <div className="flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-sm text-amber-300">
              <AlertTriangle className="h-4 w-4" /> {conflicts.size} ride{conflicts.size > 1 ? 's have' : ' has'} {t('rides.aDriverDoubleBooked')}
            </div>
          )}
          {needsDriver > 0 && (
            <div className="flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/5 px-3 py-2 text-sm text-rose-300">
              <UserX className="h-4 w-4" /> {needsDriver} ride{needsDriver > 1 ? 's need' : ' needs'} {t('rides.aDriver')}
            </div>
          )}
          {timing.incompleteTiming.size > 0 && (
            <div className="flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-sm text-amber-300">
              <Clock className="h-4 w-4" /> {timing.incompleteTiming.size} ride{timing.incompleteTiming.size > 1 ? 's have' : ' has'} {t('rides.incompleteTimingReviewPickupAndSame')}
            </div>
          )}
        </div>
      )}

      <p className="mb-4 text-xs text-muted">{tr('ridesModule.checksCompareRecordedPickupAnd')}</p>

      <div className="flex items-center gap-1.5 mb-4">
        <button onClick={() => setShowPast(false)}
          className={cn('px-3 py-1.5 rounded-lg text-sm font-medium transition', !showPast ? 'bg-brand text-white' : 'bg-surface/50 text-muted hover:text-fg border border-border')}>
          {t('rides.upcoming')}
        </button>
        <button onClick={() => setShowPast(true)}
          className={cn('px-3 py-1.5 rounded-lg text-sm font-medium transition', showPast ? 'bg-brand text-white' : 'bg-surface/50 text-muted hover:text-fg border border-border')}>
          {t('rides.allRides')}
        </button>
      </div>

      {grouped.length === 0 ? (
        <EmptyState icon={Car} title={showPast ? tr('dialogTitle.noRidesYet') : tr('dialogTitle.noUpcomingRides')}
          description={canEdit ? tr('uiText.addARideToCoordinatePickupsDrop') : tr('uiText.noRidesAreScheduled')}
          action={canEdit && <Button onClick={openNew} className="gap-1.5"><Plus className="h-4 w-4" /> {t('rides.addRide')}</Button>} />
      ) : (
        <div className="space-y-6">
          {grouped.map(([date, dayRides]) => (
            <div key={date}>
              <h2 className="text-sm font-semibold text-fg mb-2.5">{fmtDay(date)}</h2>
              <div className="space-y-2.5">
                {dayRides.map((rl) => {
                  const r = rideById.get(rl.id)!;
                  const driverId = activeDriverId(r.driver_id, removedIds);
                  const conflicted = conflicts.has(r.id);
                  return (
                    <div key={r.id} className={cn('rounded-2xl border p-4', conflicted ? 'border-amber-500/40 bg-amber-500/[0.03]' : 'border-border bg-surface/50')}>
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-start gap-3 min-w-0">
                          <div className="mt-0.5 inline-flex h-9 w-9 items-center justify-center rounded-xl bg-brand/10 text-brand-text flex-shrink-0">
                            <Car className="h-5 w-5" />
                          </div>
                          <div className="min-w-0">
                            <div className="font-semibold text-fg flex items-center gap-2 flex-wrap">
                              {r.title}
                              <span className={cn('text-[10px] uppercase tracking-wide rounded border px-1.5 py-0.5', STATUS_STYLES[r.status])}>
                                {RIDE_STATUS_LABELS[r.status]}
                              </span>
                              {conflicted && <span className="text-[10px] uppercase tracking-wide rounded border border-amber-500/40 bg-amber-500/10 text-amber-300 px-1.5 py-0.5">{t('rides.conflict')}</span>}
                              {timing.incompleteTiming.has(r.id) && <span className="text-[10px] uppercase tracking-wide rounded border border-amber-500/40 bg-amber-500/10 text-amber-300 px-1.5 py-0.5">{t('rides.timingIncomplete')}</span>}
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
                              {r.pickup_time && <span className="inline-flex items-center gap-1"><Clock className="h-3.5 w-3.5" />{shortTime(r.pickup_time)}{r.dropoff_time ? `–${shortTime(r.dropoff_time)}` : ''}</span>}
                              {r.pickup_location && <span className="inline-flex items-center gap-1"><MapPin className="h-3.5 w-3.5" />{r.pickup_location}{r.dropoff_location ? ` → ${r.dropoff_location}` : ''}</span>}
                            </div>
                            <div className="mt-2 flex flex-wrap items-center gap-3">
                              <span className="inline-flex items-center gap-1.5 text-xs">
                                <span className="text-muted">Driver:</span>
                                {driverId ? (
                                  <span className="inline-flex items-center gap-1 text-fg"><Avatar name={memberName(driverId) ?? '?'} size={16} />{memberName(driverId)}</span>
                                ) : <span className="text-rose-400">{t('rides.unassigned')}</span>}
                              </span>
                              {r.rider_ids.length > 0 && (
                                <span className="inline-flex items-center gap-1.5 text-xs text-muted">
                                  <Users className="h-3.5 w-3.5" />
                                  {r.rider_ids.map((id) => memberName(id)).filter(Boolean).join(', ')}
                                </span>
                              )}
                            </div>
                            {r.notes && <p className="mt-2 text-sm text-fg/80">{r.notes}</p>}
                          </div>
                        </div>
                        {canEdit && (
                          <div className="flex items-center gap-1 flex-shrink-0">
                            {r.status !== 'completed' && r.status !== 'cancelled' && (
                              <button onClick={() => setStatus(r, 'completed')} aria-label={t('rides.markCompleted')} className="p-1.5 rounded-lg text-muted hover:text-emerald-400 hover:bg-elevated"><CheckCircle2 className="h-4 w-4" /></button>
                            )}
                            <button onClick={() => openEdit(r)} aria-label={t('rides.edit')} className="p-1.5 rounded-lg text-muted hover:text-fg hover:bg-elevated"><Pencil className="h-4 w-4" /></button>
                            <button onClick={() => remove(r)} aria-label={t('rides.delete')} className="p-1.5 rounded-lg text-muted hover:text-rose-400 hover:bg-elevated"><Trash2 className="h-4 w-4" /></button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Ride modal */}
      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title={form.id ? tr('dialogTitle.editRide') : tr('dialogTitle.addRide')}>
        <form onSubmit={save} className="space-y-4">
          <Field label={tr('rides.whatsTheRideFor')} required>
            {(id) => <Input id={id} value={form.title} onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))} placeholder={t('rides.eGSoccerPracticeDropOff')} autoFocus />}
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('rides.date')} required>
              {(id) => <Input id={id} type="date" value={form.ride_date} onChange={(e) => setForm((f) => ({ ...f, ride_date: e.target.value }))} />}
            </Field>
            <Field label={t('rides.status')}>
              {(id) => (
                <Select id={id} value={form.status} onChange={(e) => setForm((f) => ({ ...f, status: e.target.value as RideStatus }))}>
                  {(Object.keys(RIDE_STATUS_LABELS) as RideStatus[]).map((s) => <option key={s} value={s}>{RIDE_STATUS_LABELS[s]}</option>)}
                </Select>
              )}
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('rides.pickupTime')}>
              {(id) => <Input id={id} type="time" value={form.pickup_time} onChange={(e) => setForm((f) => ({ ...f, pickup_time: e.target.value }))} />}
            </Field>
            <Field label={t('rides.dropOffTime')}>
              {(id) => <Input id={id} type="time" value={form.dropoff_time} onChange={(e) => setForm((f) => ({ ...f, dropoff_time: e.target.value }))} />}
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('rides.pickupLocation')}>
              {(id) => <Input id={id} value={form.pickup_location} onChange={(e) => setForm((f) => ({ ...f, pickup_location: e.target.value }))} placeholder={t('rides.home')} />}
            </Field>
            <Field label={t('rides.dropOffLocation')}>
              {(id) => <Input id={id} value={form.dropoff_location} onChange={(e) => setForm((f) => ({ ...f, dropoff_location: e.target.value }))} placeholder={t('rides.field3')} />}
            </Field>
          </div>
          <Field label={t('rides.driver')}>
            {(id) => (
              <Select id={id} value={form.driver_id} onChange={(e) => setForm((f) => ({ ...f, driver_id: e.target.value }))}>
                <option value="">{t('rides.needsADriver')}</option>
                {members.map((m) => <option key={m.id} value={m.id}>{m.display_name}</option>)}
              </Select>
            )}
          </Field>
          <div>
            <span className="block text-sm font-medium text-fg mb-1.5">{t('rides.riders')}</span>
            <div className="flex max-h-32 flex-wrap gap-1.5 overflow-y-auto">
              {members.map((m) => (
                <button key={m.id} type="button" onClick={() => toggleRider(m.id)}
                  className={cn('inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition',
                    form.rider_ids.includes(m.id) ? 'bg-brand text-white border-brand' : 'bg-surface/50 text-muted border-border hover:text-fg')}>
                  <Avatar name={m.display_name} size={16} />{m.display_name}
                </button>
              ))}
            </div>
          </div>
          <Field label={t('rides.notes')}>
            {(id) => <Textarea id={id} value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} placeholder={t('rides.carSeatNeededBringCleats')} />}
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setModalOpen(false)}>{t('rides.cancel')}</Button>
            <Button type="submit" disabled={saving}>{saving ? 'Saving…' : form.id ? 'Save changes' : 'Add ride'}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
