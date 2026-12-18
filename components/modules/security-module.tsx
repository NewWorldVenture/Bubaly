'use client';

import { useMemo, useState } from 'react';
import { ShieldAlert, ShieldCheck, Plus, Trash2, Check, RotateCcw } from 'lucide-react';
import { useApp } from '@/components/app/app-context';
import { useRealtimeQuery } from '@/lib/hooks/use-realtime-query';
import { createClient } from '@/lib/supabase/client';
import { describeDbError, wroteNoRows } from '@/lib/supabase/errors';
import { useToast } from '@/components/ui/toast';
import { Modal } from '@/components/ui/modal';
import { Input, Textarea, Field, Select } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { ErrorState, SkeletonList, EmptyState } from '@/components/ui/states';
import { useFormat } from '@/components/i18n/use-format';
import { SECURITY_KINDS, SECURITY_SEVERITIES, severityMeta, sortEvents, summarizeSecurity, type EventLike } from '@/lib/home/security';
import type { Tables } from '@/lib/database.types';
import { usePlural, useTranslations } from '@/components/i18n/locale-provider';
import { fromLocalInput, toLocalInput } from '@/lib/time/local-input';
import { useFamilyClock } from '@/components/i18n/use-format';

type Event = Tables<'home_security_events'>;
// The `datetime-local` box reads and writes the FAMILY's wall clock (TIME-003).
const blank = (timeZone: string) => ({ kind: 'alert', severity: 'info', title: '', detail: '', occurred_at: toLocalInput(new Date().toISOString(), timeZone) });

export function SecurityModule() {
  const clock = useFamilyClock();
  const { fmtDate } = useFormat();
  const tr = useTranslations();
  const plural = usePlural();
  const { familyId, userId } = useApp();
  const { success, error: toastError } = useToast();

  const { data: events, loading, error, refresh } = useRealtimeQuery<Event>({
    table: 'home_security_events', familyId, deps: [familyId],
    // Bound the read: home_security_events auto-accumulates over time, but the views
    // are recent-focused (7-day count, 14-day activity strip, recent event list).
    // Load a rolling 365-day window (hard-capped at 1000 rows) instead of the full
    // history so the client payload stays bounded as events pile up.
    fetcher: (sb) => sb.from('home_security_events').select('*').eq('family_id', familyId)
      .gte('occurred_at', new Date(Date.now() - 365 * 24 * 60 * 60 * 1000).toISOString())
      .order('occurred_at', { ascending: false }).limit(1000),
  });

  const [saving, setSaving] = useState(false);

  const [form, setForm] = useState<ReturnType<typeof blank> | null>(null);
  const [tab, setTab] = useState<'all' | 'open' | 'resolved'>('all');
  const all = useMemo(() => events ?? [], [events]);
  const sorted = useMemo(() => sortEvents(all as (Event & EventLike)[]), [all]);
  const stats = useMemo(() => summarizeSecurity(all as EventLike[]), [all]);

  const visible = useMemo(() => {
    if (tab === 'open') return sorted.filter(e => !e.resolved);
    if (tab === 'resolved') return sorted.filter(e => e.resolved);
    return sorted;
  }, [sorted, tab]);

  const weekCount = useMemo(() => {
    const cutoff = Date.now() - 7 * 86400_000;
    return all.filter(e => new Date(e.occurred_at).getTime() >= cutoff).length;
  }, [all]);

  // 14-day activity strip (today rightmost).
  const strip = useMemo(() => {
    const days = Array.from({ length: 14 }, (_, i) => {
      // The family's last fourteen days, by calendar day (TIME-003).
      return { key: clock.wallKey(clock.addDays(clock.wallToday(), -(13 - i))), count: 0, critical: false };
    });
    const byKey = new Map(days.map(d => [d.key, d]));
    for (const e of all) {
      const k = clock.dayKeyOf(e.occurred_at);
      const d = byKey.get(k);
      if (d) { d.count += 1; if (e.severity === 'critical' && !e.resolved) d.critical = true; }
    }
    return days;
  }, [all, clock]);
  const stripMax = Math.max(1, ...strip.map(d => d.count));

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
      if (!form.title.trim()) return toastError(tr('securityModule.titleRequired'));
      // An emptied or unreadable When box is said out loud, not thrown.
      const occurredAt = fromLocalInput(form.occurred_at, clock.timeZone);
      if (!occurredAt || Number.isNaN(Date.parse(occurredAt))) return toastError(tr('securityModule.whenRequired'));
      const row = { kind: form.kind, severity: form.severity, title: form.title.trim(), detail: form.detail.trim() || null, occurred_at: new Date(occurredAt).toISOString() };
      const { error } = await createClient().from('home_security_events').insert({ ...row, family_id: familyId, created_by: userId });
      if (error) return toastError(describeDbError(error));
      success(tr('securityModule.logged')); setForm(null);
      // home_security_events is not in the realtime publication: re-read, or the
      // event just logged would not show until a reload.
      await refresh();
    } finally {
      setSaving(false);
    }
  }
  async function toggleResolved(ev: Event) {
    // Under RLS a refused row comes back with no error and zero rows, which this used to report as done. Audit C1-S9-86.
    const { data: updated, error } = await createClient().from('home_security_events').update({ resolved: !ev.resolved, resolved_at: !ev.resolved ? new Date().toISOString() : null }).eq('id', ev.id).select('id');
    if (error) toastError(describeDbError(error));
    else if (wroteNoRows(updated)) toastError(tr('errors.thatChangeWasNotSaved'));
    else await refresh();
  }
  async function remove(id: string) {
    if (!confirm(tr('securityModule.deleteThisEvent'))) return;
    const { data: removed, error } = await createClient().from('home_security_events').delete().eq('id', id).select('id');
    if (error) toastError(describeDbError(error)); else if (wroteNoRows(removed)) toastError(tr('errors.thatChangeWasNotSaved')); else { success(tr('securityModule.deleted')); await refresh(); }
  }

  if (loading) return <SkeletonList />;
  if (error) return <ErrorState message={tr('securityModule.couldNotLoadSecurityEvents')} onRetry={refresh} />;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="flex items-center gap-2 text-base font-semibold"><ShieldAlert className="h-4 w-4 text-brand-text" /> {tr('security.securityAlerts')}</h1>
        <Button onClick={() => setForm(blank(clock.timeZone))}><Plus className="h-4 w-4" /> {tr('security.logEvent')}</Button>
      </div>

      <div className={`flex items-center gap-3 rounded-2xl border p-4 ${stats.allClear ? 'border-success/30 bg-success/5' : 'border-amber-500/30 bg-amber-500/5'}`}>
        {stats.allClear ? <ShieldCheck className="h-6 w-6 text-success" /> : <ShieldAlert className="h-6 w-6 text-amber-500" />}
        <div className="min-w-0 flex-1">
          <p className="font-semibold">{stats.allClear ? 'All clear' : plural('security.openAlerts', stats.open)}</p>
          <p className="text-xs text-muted">{stats.openCritical} {tr('security.critical')} {stats.openWarning} {tr('security.warning')} {stats.total} {tr('security.totalLogged')}</p>
        </div>
        {/* 14-day activity strip */}
        <div className="hidden items-end gap-0.5 sm:flex" aria-hidden>
          {strip.map(d => (
            <span key={d.key} title={`${d.key}: ${d.count}`}
              className={`w-1.5 rounded-t ${d.critical ? 'bg-danger' : d.count > 0 ? 'bg-brand/70' : 'bg-border'}`}
              style={{ height: `${6 + (d.count / stripMax) * 22}px` }} />
          ))}
        </div>
      </div>

      {/* Stats */}
      <div className="grid-stats">
        {[
          { label: tr('securityModule.stat.open'), value: stats.open, icon: '🚨', color: stats.open ? 'text-amber-400' : 'text-success' },
          { label: tr('securityModule.stat.critical'), value: stats.openCritical, icon: '🔴', color: stats.openCritical ? 'text-danger' : 'text-muted' },
          { label: tr('securityModule.stat.thisWeek'), value: weekCount, icon: '🗓️', color: 'text-brand-text' },
          { label: tr('securityModule.stat.resolved'), value: stats.total - stats.open, icon: '✅', color: 'text-success' },
        ].map(s => (
          <div key={s.label} className="stat-card">
            <span className="text-2xl">{s.icon}</span>
            <div>
              <div className={`text-2xl font-bold ${s.color}`}>{s.value}</div>
              <div className="text-[11px] text-muted">{s.label}</div>
            </div>
          </div>
        ))}
      </div>

      {/* Filter tabs */}
      <div className="tab-bar">
        {(['all', 'open', 'resolved'] as const).map(t => (
          <button key={t} onClick={() => setTab(t)}
            className={`tab-item capitalize ${tab === t ? 'tab-item-active' : 'tab-item-inactive'}`}>
            {t}{t === 'open' && stats.open > 0 ? ` (${stats.open})` : ''}
          </button>
        ))}
      </div>

      {visible.length === 0 ? (
        <EmptyState icon={ShieldCheck} title={tr('security.noSecurityEvents')} description={tr('securityModule.logAlarmTriggersCameraEvents')} />
      ) : (
        <div className="space-y-2">
          {visible.map((ev) => {
            const meta = severityMeta(ev.severity);
            return (
              <div key={ev.id} className={`flex items-start gap-3 rounded-xl border bg-surface/40 p-3 ${ev.resolved ? 'border-border' : meta.tone === 'danger' ? 'border-danger/40' : meta.tone === 'warning' ? 'border-amber-500/40' : 'border-border'}`}>
                <span className={`mt-0.5 rounded px-1.5 py-0.5 text-[10px] ${meta.tone === 'danger' ? 'bg-danger/15 text-danger' : meta.tone === 'warning' ? 'bg-amber-500/15 text-amber-500' : 'bg-border/40 text-muted'}`}>{meta.label}</span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium">{ev.title} <span className="text-xs font-normal text-muted">· {ev.kind}</span></p>
                  {ev.detail && <p className="text-xs text-muted">{ev.detail}</p>}
                  <p className="mt-0.5 text-[11px] text-muted">{fmtDate(ev.occurred_at)}{ev.resolved ? ' · resolved' : ''}</p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <button onClick={() => toggleResolved(ev)} className="text-muted hover:text-fg" title={ev.resolved ? tr('dialogTitle.reopen') : tr('dialogTitle.resolve')}>{ev.resolved ? <RotateCcw className="h-4 w-4" /> : <Check className="h-4 w-4" />}</button>
                  <button onClick={() => remove(ev.id)} className="text-muted hover:text-danger" aria-label={tr('security.delete')}><Trash2 className="h-4 w-4" /></button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {form && (
        <Modal open onClose={() => setForm(null)} title={tr('security.logSecurityEvent')}>
          <form onSubmit={save} className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <Field label={tr('security.type')}>{(id) => <Select id={id} value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>{SECURITY_KINDS.map((k) => <option key={k} value={k}>{k}</option>)}</Select>}</Field>
              <Field label={tr('security.severity')}>{(id) => <Select id={id} value={form.severity} onChange={(e) => setForm({ ...form, severity: e.target.value })}>{SECURITY_SEVERITIES.map((s) => <option key={s} value={s}>{severityMeta(s).label}</option>)}</Select>}</Field>
            </div>
            <Field label={tr('security.title')}>{(id) => <Input id={id} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder={tr('security.frontDoorOpenedAt2am')} />}</Field>
            <Field label={tr('security.when')}>{(id) => <Input id={id} type="datetime-local" value={form.occurred_at} onChange={(e) => setForm({ ...form, occurred_at: e.target.value })} />}</Field>
            <Field label={tr('security.detail')}>{(id) => <Textarea id={id} value={form.detail} onChange={(e) => setForm({ ...form, detail: e.target.value })} />}</Field>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setForm(null)}>{tr('security.cancel')}</Button>
              <Button type="submit" loading={saving}>{tr('security.logIt')}</Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
