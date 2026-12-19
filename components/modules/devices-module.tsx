'use client';

import { useMemo, useState } from 'react';
import { Cpu, Plus, Trash2, Wifi, WifiOff, HelpCircle, Pencil } from 'lucide-react';
import { useApp } from '@/components/app/app-context';
import { useRealtimeQuery } from '@/lib/hooks/use-realtime-query';
import { createClient } from '@/lib/supabase/client';
import { describeDbError, wroteNoRows } from '@/lib/supabase/errors';
import { useToast } from '@/components/ui/toast';
import { Modal } from '@/components/ui/modal';
import { Input, Textarea, Field, Select } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { ErrorState, SkeletonList, EmptyState } from '@/components/ui/states';
import { DEVICE_TYPES, DEVICE_INTEGRATIONS, DEVICE_STATUSES, integrationLabel, summarizeDevices, groupByRoom, type DeviceLike } from '@/lib/home/devices';
import type { Tables } from '@/lib/database.types';
import { useTranslations } from '@/components/i18n/locale-provider';

type Device = Tables<'smart_devices'>;
const blank = () => ({ id: '', name: '', type: 'light', room: '', brand: '', integration: 'manual', status: 'unknown', last_state: '', note: '' });

const STATUS_ICON = { online: Wifi, offline: WifiOff, unknown: HelpCircle } as const;

export function DevicesModule() {
  const tr = useTranslations();
  const { familyId, userId } = useApp();
  const { success, error: toastError } = useToast();

  const { data: devices, loading, setData, error, refresh } = useRealtimeQuery<Device>({
    table: 'smart_devices', familyId, deps: [familyId],
    fetcher: (sb) => sb.from('smart_devices').select('*').eq('family_id', familyId).order('room').order('name'),
  });

  const [saving, setSaving] = useState(false);

  const [form, setForm] = useState<ReturnType<typeof blank> | null>(null);
  const all = useMemo(() => devices ?? [], [devices]);
  const stats = useMemo(() => summarizeDevices(all as DeviceLike[]), [all]);
  const groups = useMemo(() => groupByRoom((all) as (Device & DeviceLike)[]), [all]);

  async function save(e: React.FormEvent) {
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
      if (!form) return;
      // A device with no name is not saved, and the form says why: this used to
      // return without a word, so Add looked like a button that did nothing.
      if (!form.name.trim()) return toastError(tr('actions.nameIsRequired'));
      const row = { name: form.name.trim(), type: form.type, room: form.room.trim() || null, brand: form.brand.trim() || null, integration: form.integration, status: form.status, last_state: form.last_state.trim() || null, note: form.note.trim() || null };
      const supabase = createClient();
      // Under RLS a refused row comes back with no error and zero rows, which this used to report as done. Audit C1-S9-77.
      const { data: saved, error } = form.id
        ? await supabase.from('smart_devices').update(row).eq('id', form.id).select('id')
        : await supabase.from('smart_devices').insert({ ...row, family_id: familyId, created_by: userId }).select('id');
      if (error) return toastError(describeDbError(error));
      if (wroteNoRows(saved)) return toastError(tr('errors.thatChangeWasNotSaved'));
      // smart_devices is in no realtime publication: nothing tells this list
      // about its own writes, so each confirmed one re-reads it. Without this
      // an added device never appeared (and a second Add saved it twice), an
      // edit kept showing the old values, and a deleted one stayed on screen.
      void refresh();
      success(form.id ? 'Updated' : 'Added'); setForm(null);
    } finally {
      setSaving(false);
    }
  }
  async function cycleStatus(d: Device) {
    const next = d.status === 'online' ? 'offline' : d.status === 'offline' ? 'unknown' : 'online';
    const { data: cycled, error } = await createClient().from('smart_devices').update({ status: next }).eq('id', d.id).select('id, status');
    if (error) toastError(describeDbError(error));
    else if (wroteNoRows(cycled)) toastError(tr('errors.thatChangeWasNotSaved'));
    else {
      // The row as saved, on screen now, so the next tap steps from it rather
      // than from the stale status and writes the same value again.
      const saved = cycled?.[0];
      if (saved) setData((rows) => rows.map((row) => (row.id === saved.id ? { ...row, status: saved.status } : row)));
      void refresh();
    }
  }
  async function remove(id: string) {
    if (!confirm(tr('devicesModule.deleteThisDevice'))) return;
    const { data: deleted, error } = await createClient().from('smart_devices').delete().eq('id', id).select('id');
    if (error) toastError(describeDbError(error));
    else if (wroteNoRows(deleted)) toastError(tr('errors.thatChangeWasNotSaved'));
    else { void refresh(); success(tr('devicesModule.deleted')); }
  }
  function edit(d: Device) {
    setForm({ id: d.id, name: d.name, type: d.type, room: d.room ?? '', brand: d.brand ?? '', integration: d.integration, status: d.status, last_state: d.last_state ?? '', note: d.note ?? '' });
  }

  if (loading) return <SkeletonList />;
  if (error) return <ErrorState message={tr('devicesModule.couldNotLoadFamilyDevices')} onRetry={refresh} />;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-base font-semibold"><Cpu className="h-4 w-4 text-brand-text" /> {tr('devices.smartHome')}</h1>
          <p className="text-xs text-muted">{tr('devices.unifiedRegistryOfEveryConnectedDevice')}</p>
        </div>
        <Button onClick={() => setForm(blank())}><Plus className="h-4 w-4" /> {tr('devices.addDevice')}</Button>
      </div>

      <div className="grid grid-cols-3 gap-3">
        <div className="rounded-2xl border border-border bg-surface/40 p-4"><p className="text-xs text-muted">{tr('devices.devices')}</p><p className="text-xl font-bold">{stats.total}</p></div>
        <div className="rounded-2xl border border-border bg-surface/40 p-4"><p className="text-xs text-muted">{tr('devices.online')}</p><p className="text-xl font-bold text-success">{stats.online}</p></div>
        <div className="rounded-2xl border border-border bg-surface/40 p-4"><p className="text-xs text-muted">{tr('devices.offline')}</p><p className="text-xl font-bold text-danger">{stats.offline}</p></div>
      </div>

      {all.length === 0 ? (
        <EmptyState icon={Cpu} title={tr('devices.noDevicesYet')} description={tr('devicesModule.addYourSmartLightsLocks')} />
      ) : groups.map((g) => (
        <div key={g.room}>
          <h4 className="mb-2 text-sm font-semibold">{g.room}</h4>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {g.devices.map((d) => {
              const Icon = STATUS_ICON[d.status as keyof typeof STATUS_ICON] ?? HelpCircle;
              return (
                <div key={d.id} className="flex items-center gap-3 rounded-xl border border-border bg-surface/40 p-3">
                  <button onClick={() => cycleStatus(d)} title={tr('devices.cycleStatus')} className={d.status === 'online' ? 'text-success' : d.status === 'offline' ? 'text-danger' : 'text-muted'}><Icon className="h-4 w-4" /></button>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{d.name}</p>
                    <p className="text-xs text-muted">{d.type}{d.brand ? ` · ${d.brand}` : ''} · {integrationLabel(d.integration)}{d.last_state ? ` · ${d.last_state}` : ''}</p>
                  </div>
                  <button onClick={() => edit(d)} className="text-muted hover:text-fg" aria-label={tr('devices.edit')}><Pencil className="h-4 w-4" /></button>
                  <button onClick={() => remove(d.id)} className="text-muted hover:text-danger" aria-label={tr('devices.delete')}><Trash2 className="h-4 w-4" /></button>
                </div>
              );
            })}
          </div>
        </div>
      ))}

      {form && (
        <Modal open onClose={() => setForm(null)} title={form.id ? tr('dialogTitle.editDevice') : tr('dialogTitle.addDevice')}>
          <form onSubmit={save} className="space-y-3">
            <Field label={tr('devices.name')} required>{(id) => <Input id={id} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder={tr('devices.livingRoomLamp')} />}</Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label={tr('devices.type')}>{(id) => <Select id={id} value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>{DEVICE_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}</Select>}</Field>
              <Field label={tr('devices.room')}>{(id) => <Input id={id} value={form.room} onChange={(e) => setForm({ ...form, room: e.target.value })} />}</Field>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label={tr('devices.brand')}>{(id) => <Input id={id} value={form.brand} onChange={(e) => setForm({ ...form, brand: e.target.value })} />}</Field>
              <Field label={tr('devices.integration')}>{(id) => <Select id={id} value={form.integration} onChange={(e) => setForm({ ...form, integration: e.target.value })}>{DEVICE_INTEGRATIONS.map((i) => <option key={i} value={i}>{integrationLabel(i)}</option>)}</Select>}</Field>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label={tr('devices.status')}>{(id) => <Select id={id} value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>{DEVICE_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}</Select>}</Field>
              <Field label={tr('devices.lastState')}>{(id) => <Input id={id} value={form.last_state} onChange={(e) => setForm({ ...form, last_state: e.target.value })} placeholder={tr('devices.on72FLocked')} />}</Field>
            </div>
            <Field label={tr('devices.note')}>{(id) => <Textarea id={id} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />}</Field>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setForm(null)}>{tr('devices.cancel')}</Button>
              <Button type="submit" loading={saving}>{form.id ? 'Save' : 'Add'}</Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
