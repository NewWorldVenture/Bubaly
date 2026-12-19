'use client';

import { useMemo, useState } from 'react';
import { MonitorSmartphone, Plus, Trash2, Flame, Gauge, Settings2 } from 'lucide-react';
import { useApp } from '@/components/app/app-context';
import { isManager } from '@/lib/constants/roles';
import { progressBarA11y } from '@/lib/ui/a11y';
import { useRealtimeQuery } from '@/lib/hooks/use-realtime-query';
import { createClient } from '@/lib/supabase/client';
import { describeDbError, wroteNoRows } from '@/lib/supabase/errors';
import { useToast } from '@/components/ui/toast';
import { Modal } from '@/components/ui/modal';
import { Input, Textarea, Field, Select } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Avatar } from '@/components/ui/avatar';
import { SkeletonList, ErrorState, EmptyState } from '@/components/ui/states';
import { AiInsight } from '@/components/ai/ai-insight';
import { useFormat } from '@/components/i18n/use-format';
import {
  SCREEN_CATEGORIES, categoryMeta, formatMinutes, minutesOnDate, minutesInWindow,
  categoryBreakdown, balanceScore, limitProgress, underLimitStreak, type ScreenEntryLike,
} from '@/lib/screen-time/insights';
import type { Tables } from '@/lib/database.types';
import { useTranslations } from '@/components/i18n/locale-provider';
import { useFamilyClock } from '@/components/i18n/use-format';

type Entry = Tables<'screen_time_entries'>;
type Limit = Tables<'screen_time_limits'>;

// Days are the FAMILY's (TIME-003): `toISOString().slice(0, 10)` was Greenwich's.
const blank = (today: string) => ({ id: '', member_id: '', entry_date: today, minutes: '30', category: 'entertainment', device: '', note: '' });

export function ScreenTimeModule() {
  const clock = useFamilyClock();
  const { fmtDate } = useFormat();
  const t = useTranslations();
  const { familyId, userId, members, role } = useApp();
  // A daily limit is set ON a child BY a parent: only a manager sets one (the
  // database enforces the same since main's 0351), so the control is absent
  // rather than present-and-failing for everyone it does not belong to.
  // Logging time stays open to everyone. Limits, and the usage log they are
  // checked against, are a manager's to change: a child may log time but not
  // erase it (0351, 0366).
  const canSetLimits = isManager(role);
  const { success, error: toastError } = useToast();
  const memberById = useMemo(() => new Map(members.map((m) => [m.id, m])), [members]);

  const { data: entries, loading: entriesLoading, error: entriesError, refresh: refreshEntries } = useRealtimeQuery<Entry>({
    table: 'screen_time_entries', familyId, deps: [familyId],
    fetcher: (sb) => sb.from('screen_time_entries').select('*').eq('family_id', familyId).order('entry_date', { ascending: false }),
  });
  const { data: limits, loading: limitsLoading, error: limitsError, refresh: refreshLimits } = useRealtimeQuery<Limit>({
    table: 'screen_time_limits', familyId, deps: [familyId],
    fetcher: (sb) => sb.from('screen_time_limits').select('*').eq('family_id', familyId),
  });

  const loading = entriesLoading || limitsLoading;
  const error = entriesError || limitsError;
  const refresh = () => { void refreshEntries(); void refreshLimits(); };

  const [savingLimit, setSavingLimit] = useState(false);

  const [saving, setSaving] = useState(false);

  const [form, setForm] = useState<ReturnType<typeof blank> | null>(null);
  const [limitFor, setLimitFor] = useState<{ memberId: string; minutes: string } | null>(null);

  const all = useMemo(() => entries ?? [], [entries]);
  const limitByMember = useMemo(() => new Map((limits ?? []).map((l) => [l.member_id, l.daily_minutes])), [limits]);

  // A card for each member on the roster. Removal is a soft `is_active =
  // false` that leaves the removed child's entries and limit behind, and the
  // roster is the active one: a card built from an entry's member id kept a
  // removed child on screen for good, headed "Member", with their minutes and
  // a limit to set. Their entries stay in the list below.
  const memberIds = useMemo(() => {
    const ids = new Set<string>();
    for (const e of all) if (e.member_id && memberById.has(e.member_id)) ids.add(e.member_id);
    for (const m of members) ids.add(m.id);
    return [...ids];
  }, [all, members, memberById]);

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
      // An entry for no one is in nobody's total: the select is `required`, and
      // this holds for the ENTER key and a browser that does not enforce it.
      if (!form.member_id) return toastError(t('screenTimeModule.pickWhoItIsFor'));
      const supabase = createClient();
      const row = {
        member_id: form.member_id || null,
        entry_date: form.entry_date,
        minutes: Math.max(0, Math.min(1440, parseInt(form.minutes, 10) || 0)),
        category: form.category,
        device: form.device.trim() || null,
        note: form.note.trim() || null,
      };
      // Under RLS a refused row comes back with no error and zero rows, which this used to report as done. Audit C1-S9-86.
      const { data: saved, error } = form.id
        ? await supabase.from('screen_time_entries').update(row).eq('id', form.id).eq('family_id', familyId).select('id')
        : await supabase.from('screen_time_entries').insert({ ...row, family_id: familyId, logged_by: userId }).select('id');
      if (error) return toastError(describeDbError(error));
      if (wroteNoRows(saved)) return toastError(t('errors.thatChangeWasNotSaved'));
      success(form.id ? 'Updated' : 'Logged');
      setForm(null);
      // Neither table is in the realtime publication, so nothing else puts the
      // write on the screen: the page re-reads what it just changed.
      await refreshEntries();
    } finally {
      setSaving(false);
    }
  }

  async function remove(id: string) {
    if (!confirm(t('screenTimeModule.deleteThisEntry'))) return;
    const { data, error } = await createClient().from('screen_time_entries').delete().eq('id', id).eq('family_id', familyId).select('id');
    if (error) toastError(describeDbError(error));
    else if (!data?.length) toastError(t('errors.thatChangeWasNotSaved'));
    else {
      success(t('screenTimeModule.deleted'));
      await refreshEntries();
    }
  }

  async function saveLimit(e: React.FormEvent) {
    e.preventDefault();
    // A pending button AND a re-entrance guard. The guard is not redundant:
    // `disabled` covers the click, this covers the ENTER KEY, which submits the
    // form without touching the button at all.
    //
    // preventDefault() stays ABOVE it. Returning before it on the second submit
    // would hand the form to the browser's own native submission — a full page
    // navigation — which is worse than the double insert this exists to stop.
    if (savingLimit) return;
    setSavingLimit(true);
    try {
      if (!limitFor || !canSetLimits) return;
      const minutes = Math.max(0, Math.min(1440, parseInt(limitFor.minutes, 10) || 0));
      const { error } = await createClient()
        .from('screen_time_limits')
        .upsert({ family_id: familyId, member_id: limitFor.memberId, daily_minutes: minutes, created_by: userId }, { onConflict: 'family_id,member_id' });
      if (error) return toastError(describeDbError(error));
      success(t('screenTimeModule.dailyLimitSaved'));
      setLimitFor(null);
      await refreshLimits();
    } finally {
      setSavingLimit(false);
    }
  }

  if (loading) return <SkeletonList />;
  if (error) return <ErrorState message={t('screenTimeModule.couldNotLoadScreenTime')} onRetry={refresh} />;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="flex items-center gap-2 text-base font-semibold"><MonitorSmartphone className="h-4 w-4 text-brand-text" /> {t('screenTime.screenTimeBalance')}</h1>
        <div className="flex items-center gap-2">
          <AiInsight kind="screen_time" iconOnly />
          <Button onClick={() => setForm(blank(clock.todayKey()))}><Plus className="h-4 w-4" /> {t('screenTime.logTime')}</Button>
        </div>
      </div>

      {/* Per-child cards */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {memberIds.map((mid) => {
          const mEntries = all.filter((e) => e.member_id === mid) as ScreenEntryLike[];
          const m = memberById.get(mid);
          // Every figure on the card counts the family's days, the ones
          // `entry_date` is written in — 'today' already did, the week, the
          // streak and the balance counted Greenwich's.
          const todayKey = clock.todayKey();
          const usedToday = minutesOnDate(mEntries, todayKey);
          const week = minutesInWindow(mEntries, 7, todayKey);
          const limit = limitByMember.get(mid) ?? 0;
          const prog = limitProgress(usedToday, limit);
          const streak = underLimitStreak(mEntries, limit, todayKey);
          const balance = balanceScore(mEntries.filter((e) => minutesInWindow([e], 7, todayKey) > 0));
          const breakdown = categoryBreakdown(mEntries).slice(0, 3);
          return (
            <div key={mid} className="rounded-2xl border border-border bg-surface/40 p-4">
              <div className="flex items-center gap-2">
                <Avatar name={m?.display_name ?? 'Member'} size={28} />
                <p className="font-semibold">{m?.display_name ?? 'Member'}</p>
                {canSetLimits && (
                  <button onClick={() => setLimitFor({ memberId: mid, minutes: String(limit || 120) })} className="ml-auto text-muted hover:text-fg" title={t('screenTime.setDailyLimit')}>
                    <Settings2 className="h-4 w-4" />
                  </button>
                )}
              </div>
              <div className="mt-3 flex items-end justify-between">
                <div>
                  <p className="text-2xl font-bold">{formatMinutes(usedToday)}</p>
                  <p className="text-xs text-muted">today{limit > 0 ? ` / ${formatMinutes(limit)}` : ''}</p>
                </div>
                <div className="text-right text-xs">
                  <p className="inline-flex items-center gap-1"><Gauge className="h-3 w-3 text-brand-text" /> {balance}/100 balance</p>
                  <p className="text-muted">{formatMinutes(week)} {t('screenTime.thisWeek')}</p>
                </div>
              </div>
              {limit > 0 && (
                <div className="mt-3">
                  <div className="h-2 overflow-hidden rounded-full bg-border/50" {...progressBarA11y(prog.pct, t('screenTime.usedTodayPct', { pct: prog.pct }))}>
                    <div className={`h-full rounded-full ${prog.over ? 'bg-danger' : 'bg-success'}`} style={{ width: `${prog.pct}%` }} />
                  </div>
                  <p className="mt-1 flex items-center justify-between text-[11px] text-muted">
                    <span>{prog.over ? t('screenTime.overBy', { time: formatMinutes(prog.used - prog.limit) }) : t('screenTime.timeLeft', { time: formatMinutes(prog.remaining) })}</span>
                    {streak > 0 && <span className="inline-flex items-center gap-1 text-amber-500"><Flame className="h-3 w-3" /> {streak}{t('screenTime.dUnder')}</span>}
                  </p>
                </div>
              )}
              {breakdown.length > 0 && (
                <div className="mt-3 space-y-1">
                  {breakdown.map((b) => (
                    <p key={b.category} className="flex items-center justify-between text-xs">
                      <span className={categoryMeta(b.category).productive ? 'text-success' : 'text-muted'}>{categoryMeta(b.category).label}</span>
                      <span className="text-muted">{formatMinutes(b.minutes)}</span>
                    </p>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Recent entries */}
      <div className="space-y-2">
        {all.length === 0 ? (
          <EmptyState icon={MonitorSmartphone} title={t('screenTime.noScreenTimeLogged')} description={t('screenTimeModule.logTimeByCategoryTo')} />
        ) : all.slice(0, 50).map((e) => {
          const m = e.member_id ? memberById.get(e.member_id) : null;
          return (
            <div key={e.id} className="flex items-center gap-3 rounded-xl border border-border bg-surface/40 p-3">
              <div className="min-w-0 flex-1">
                <p className="text-sm">
                  <span className="font-medium">{formatMinutes(e.minutes)}</span> · <span className={categoryMeta(e.category).productive ? 'text-success' : ''}>{categoryMeta(e.category).label}</span>
                  {m ? ` · ${m.display_name}` : ''}{e.device ? ` · ${e.device}` : ''}
                </p>
                {e.note && <p className="text-xs text-muted">{e.note}</p>}
                <p className="mt-0.5 text-[11px] text-muted">{fmtDate(e.entry_date)}</p>
              </div>
              {canSetLimits && <button onClick={() => remove(e.id)} className="text-muted hover:text-danger" aria-label={t('screenTime.delete')}><Trash2 className="h-4 w-4" /></button>}
            </div>
          );
        })}
      </div>

      {form && (
        <Modal open onClose={() => setForm(null)} title={form.id ? t('dialogTitle.editScreenTime') : t('dialogTitle.logScreenTime')}>
          <form onSubmit={save} className="space-y-3">
            <Field label={t('screenTime.child')}>
              {(id) => (
                <Select id={id} required value={form.member_id} onChange={(ev) => setForm({ ...form, member_id: ev.target.value })}>
                  <option value="">{t('screenTime.select')}</option>
                  {members.map((m) => <option key={m.id} value={m.id}>{m.display_name}</option>)}
                </Select>
              )}
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('screenTime.date')}>{(id) => <Input id={id} type="date" value={form.entry_date} onChange={(ev) => setForm({ ...form, entry_date: ev.target.value })} />}</Field>
              <Field label={t('screenTime.minutes')}>{(id) => <Input id={id} type="number" min="0" max="1440" value={form.minutes} onChange={(ev) => setForm({ ...form, minutes: ev.target.value })} />}</Field>
            </div>
            <Field label={t('screenTime.category')}>
              {(id) => (
                <Select id={id} value={form.category} onChange={(ev) => setForm({ ...form, category: ev.target.value })}>
                  {SCREEN_CATEGORIES.map((c) => <option key={c} value={c}>{categoryMeta(c).label}</option>)}
                </Select>
              )}
            </Field>
            <Field label={t('screenTime.deviceOptional')}>{(id) => <Input id={id} value={form.device} onChange={(ev) => setForm({ ...form, device: ev.target.value })} placeholder={t('screenTime.ipadSwitchTv')} />}</Field>
            <Field label={t('screenTime.noteOptional')}>{(id) => <Textarea id={id} value={form.note} onChange={(ev) => setForm({ ...form, note: ev.target.value })} />}</Field>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setForm(null)}>{t('screenTime.cancel')}</Button>
              <Button type="submit" loading={saving}>{form.id ? 'Save' : 'Log it'}</Button>
            </div>
          </form>
        </Modal>
      )}

      {limitFor && (
        <Modal open onClose={() => setLimitFor(null)} title={t('screenTime.dailyScreenTimeLimit')}>
          <form onSubmit={saveLimit} className="space-y-3">
            <Field label={t('screenTime.dailyLimitMinutes')}>
              {(id) => <Input id={id} type="number" min="0" max="1440" value={limitFor.minutes} onChange={(ev) => setLimitFor({ ...limitFor, minutes: ev.target.value })} />}
            </Field>
            <p className="text-xs text-muted">{t('screenTime.set0ToRemoveTheLimit')}</p>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setLimitFor(null)}>{t('screenTime.cancel')}</Button>
              <Button type="submit" loading={savingLimit}>{t('screenTime.saveLimit')}</Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
