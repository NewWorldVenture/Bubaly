'use client';

import { useMemo, useState } from 'react';
import { Apple, Plus, Trash2, Flame, Droplet } from 'lucide-react';
import { useApp } from '@/components/app/app-context';
import { recordScope, rowsInScope } from '@/lib/health/record-scope';
import { useRealtimeQuery } from '@/lib/hooks/use-realtime-query';
import { createClient } from '@/lib/supabase/client';
import { describeDbError, wroteNoRows } from '@/lib/supabase/errors';
import { useToast } from '@/components/ui/toast';
import { useConfirm } from '@/components/ui/confirm';
import { PageHeader } from '@/components/app/page-header';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { Input, Field, Select } from '@/components/ui/input';
import { Avatar } from '@/components/ui/avatar';
import { SkeletonList, EmptyState, ErrorState } from '@/components/ui/states';
import { cn } from '@/lib/utils/cn';
import type { Tables } from '@/lib/database.types';
import { dailyTotals, groupByMeal, MEAL_META, MEALS } from '@/lib/meals/tracker';
import { useTranslations } from '@/components/i18n/locale-provider';
import { useFamilyClock, useFormat } from '@/components/i18n/use-format';

type Log = Tables<'nutrition_logs'>;

export function NutritionView() {
  const t = useTranslations();
  const askConfirm = useConfirm();
  const { fmtNumber, fmtDate } = useFormat();
  const { familyId, userId, members, selfMember, role } = useApp();
  const { success, error: toastError } = useToast();
  const memberById = useMemo(() => new Map(members.map((m) => [m.id, m])), [members]);

  // The FAMILY's day, not Greenwich's: `logged_on` is a DATE the family reads
  // as "today", and the totals below are a day's.
  const clock = useFamilyClock();
  const today = clock.todayKey();
  const [member, setMember] = useState<string>(selfMember?.id ?? members[0]?.id ?? '');
  const [form, setForm] = useState(false);
  // The day on screen: the family's today until someone picks another. An entry
  // can be logged for any day, so any day has to be reachable — otherwise a
  // meal logged for yesterday is saved, announced, and never seen or removable.
  const [picked, setPicked] = useState<string | null>(null);
  const day = picked ?? today;

  // nutrition_logs is not in the realtime publication (REALTIME_TABLES), so no
  // channel ever tells this screen about a write — its own included. Every
  // confirmed write below reads the list back itself (H8).
  const { data: rows, loading, error, refresh } = useRealtimeQuery<Log>({
    table: 'nutrition_logs', familyId, deps: [familyId],
    fetcher: (sb) => sb.from('nutrition_logs').select('*').eq('family_id', familyId).order('created_at', { ascending: false }).limit(400),
  });

  // Anyone may log a meal for anyone; whose intake this screen shows is the
  // held 0506's rule: a manager or the member themselves sees it all, anyone
  // else only the entries they logged (lib/health/record-scope).
  const scope = recordScope(role, userId, memberById.get(member));
  const logs = useMemo(() => (member ? rowsInScope(rows ?? [], member, scope, userId) : rows ?? []), [rows, member, scope, userId]);
  const todayLogs = useMemo(() => logs.filter((l) => l.logged_on === day), [logs, day]);
  const totals = useMemo(() => dailyTotals(logs, day, member || undefined), [logs, day, member]);
  const byMeal = useMemo(() => groupByMeal(todayLogs), [todayLogs]);

  async function remove(l: Log) {
    if (!(await askConfirm({ title: t('confirm.removeNamed', { name: l.item }), body: t('confirm.cannotBeUndone') }))) return;
    // RLS filters this delete rather than refusing it, so the silent path was a
    // removal that did not happen and said nothing at all — this function had no
    // success toast either, which made the no-op completely invisible. Audit C1-S9-84.
    const { data: removed, error } = await createClient().from('nutrition_logs').delete()
      .eq('id', l.id).eq('family_id', familyId).select('id');
    if (error) toastError(describeDbError(error));
    else if (wroteNoRows(removed)) toastError(t('errors.thatChangeWasNotSaved'));
    else await refresh();
  }

  // Read the list back, then go to where the entry is: the member and the day
  // it was logged for, which need not be the ones that were on screen.
  async function showLogged(entry: { member_id: string | null; logged_on: string }) {
    await refresh();
    if (entry.member_id) setMember(entry.member_id);
    setPicked(entry.logged_on === today ? null : entry.logged_on);
  }

  // A genuine read failure must surface + be retryable, not silently render as an
  // empty tracker. (Missing-table/offline are already degraded to empty by the hook.)
  if (error) return <ErrorState message={t('nutritionView.couldNotLoadNutritionLogs')} onRetry={refresh} />;

  return (
    <div className="module-page">
      <PageHeader title={t('nutrition.nutritionTracker')} description={t('nutritionView.logMealsAndTrackCalories')}
        action={<Button onClick={() => setForm(true)}><Plus className="h-4 w-4" /> {t('nutrition.logFood')}</Button>} />

      {/* Member tabs, and the day shown */}
      <div className="flex flex-wrap items-center gap-2">
      <div className="flex min-w-0 flex-1 gap-2 overflow-x-auto pb-1">
        {members.filter((m) => m.is_active).map((m) => (
          <button key={m.id} type="button" aria-pressed={member === m.id} onClick={() => setMember(m.id)}
            className={cn('flex shrink-0 items-center gap-2 rounded-full px-3 py-1.5 text-sm whitespace-nowrap transition', member === m.id ? 'bg-brand text-brand-fg' : 'bg-surface/60 hover:bg-surface')}>
            <Avatar name={m.display_name} color={m.color} size={20} /> {m.display_name}
          </button>
        ))}
      </div>
        <Input type="date" aria-label={t('nutrition.date')} value={day} className="w-auto shrink-0"
          onChange={(e) => setPicked(e.target.value && e.target.value !== today ? e.target.value : null)} />
      </div>

      {scope === 'authored' && member && (
        <p role="note" className="rounded-xl border border-border bg-surface/40 px-4 py-3 text-sm text-muted">
          {t('nutritionView.onlyTheMealsYouLogged', { name: memberById.get(member)?.display_name ?? '' })}
        </p>
      )}

      {/* The day's totals */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label={t('nutrition.calories')} value={fmtNumber(totals.calories)} icon={Flame} tint="text-amber-400" />
        <Stat label={t('nutrition.protein')} value={`${totals.protein_g}g`} icon={Apple} tint="text-emerald-400" />
        <Stat label={t('nutrition.carbsFat')} value={`${totals.carbs_g} / ${totals.fat_g}g`} icon={Apple} tint="text-blue-400" />
        <Stat label={t('nutrition.water')} value={`${(totals.water_ml / 1000).toFixed(1)}L`} icon={Droplet} tint="text-sky-400" />
      </div>

      {loading ? <SkeletonList /> : todayLogs.length === 0 ? (
        <EmptyState icon={Apple}
          title={day === today ? t('nutrition.nothingLoggedToday') : t('nutritionView.nothingLoggedOn', { date: fmtDate(day) })}
          description={day === today ? t('nutritionView.logAMealOrSnack') : undefined}
          action={<Button onClick={() => setForm(true)}><Plus className="h-4 w-4" /> {t('nutrition.logFood')}</Button>} />
      ) : (
        <div className="space-y-4">
          {byMeal.map(({ meal, items }) => (
            <section key={meal}>
              <h2 className="mb-2 text-sm font-bold">{MEAL_META[meal]?.emoji} {MEAL_META[meal]?.label ?? meal}</h2>
              <div className="space-y-1.5">
                {items.map((l) => (
                  <div key={l.id} className="group flex items-center gap-3 rounded-xl border border-border bg-surface/40 px-3 py-2.5">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold">{l.item}</p>
                      <p className="truncate text-xs text-muted">{l.calories} cal · P {Number(l.protein_g)}g · C {Number(l.carbs_g)}g · F {Number(l.fat_g)}g{l.water_ml ? ` · 💧 ${l.water_ml}ml` : ''}</p>
                    </div>
                    <button onClick={() => remove(l)} className="rounded-lg p-1.5 text-muted opacity-100 sm:opacity-0 transition hover:text-danger sm:group-hover:opacity-100 focus-visible:opacity-100 coarse:opacity-100" aria-label={t('nutritionView.delete')}><Trash2 className="h-4 w-4" /></button>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}

      {form && <LogModal members={members} defaultMember={member} familyId={familyId} userId={userId} today={day}
        onLogged={showLogged} onClose={() => setForm(false)} />}
    </div>
  );
}

function Stat({ label, value, icon: Icon, tint }: { label: string; value: string; icon: typeof Apple; tint: string }) {
  return (
    <div className="rounded-2xl border border-border bg-surface/40 p-4">
      <div className="mb-1 flex items-center justify-between"><p className="text-xs text-muted">{label}</p><Icon className={cn('h-4 w-4', tint)} /></div>
      <p className={cn('text-xl font-black tabular-nums', tint)}>{value}</p>
    </div>
  );
}

function LogModal({ members, defaultMember, familyId, userId, today, onLogged, onClose }: {
  members: Tables<'family_members'>[]; defaultMember: string; familyId: string; userId: string;
  /** The day on screen (the family's today unless another was picked) — the default `logged_on`. */
  today: string;
  /** Read the list back and show the entry's member and day, so it is on screen without a reload. */
  onLogged: (entry: { member_id: string | null; logged_on: string }) => Promise<void>;
  onClose: () => void;
}) {
  const t = useTranslations();
  const { success, error: toastError } = useToast();
  const [saving, setSaving] = useState(false);
  const [v, setV] = useState({ member_id: defaultMember, meal: 'breakfast', item: '', calories: '', protein_g: '', carbs_g: '', fat_g: '', water_ml: '', logged_on: today });

  // Only a member with a tab can be picked: an entry for nobody, or for an
  // inactive member, would be saved and then shown under no tab at all.
  const choices = members.filter((m) => m.is_active || m.id === defaultMember);

  // No amount on a log is below zero: a negative one (the field's min stops it
  // in a browser, not on every path) is saved as 0, never taken off the day.
  const num = (x: string) => { const n = parseFloat(x); return Number.isFinite(n) ? Math.max(0, n) : 0; };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!v.item.trim()) return toastError(t('nutritionView.addAFoodItem'));
    setSaving(true);
    const { data: logged, error } = await createClient().from('nutrition_logs').insert({
      family_id: familyId, member_id: v.member_id || null, logged_on: v.logged_on, meal: v.meal, item: v.item.trim(),
      calories: Math.round(num(v.calories)), protein_g: num(v.protein_g), carbs_g: num(v.carbs_g), fat_g: num(v.fat_g),
      water_ml: Math.round(num(v.water_ml)), created_by: userId,
    }).select('id').single();
    if (error) { setSaving(false); return toastError(describeDbError(error)); }
    if (!logged) { setSaving(false); return toastError(t('errors.thatChangeWasNotSaved')); }
    await onLogged({ member_id: v.member_id || null, logged_on: v.logged_on });
    setSaving(false);
    success(t('nutritionView.logged'));
    onClose();
  }

  return (
    <Modal open onClose={onClose} title={t('nutrition.logFood')}>
      <form onSubmit={submit} className="space-y-4">
        <Field label={t('nutrition.foodItem')}>{(id) => <Input id={id} value={v.item} onChange={(e) => setV({ ...v, item: e.target.value })} placeholder={t('nutritionView.oatmealWithBerries')} required autoFocus />}</Field>
        <div className="grid grid-cols-3 gap-3">
          <Field label={t('nutrition.member')}>{(id) => <Select id={id} value={v.member_id} onChange={(e) => setV({ ...v, member_id: e.target.value })}>{!defaultMember && <option value="">—</option>}{choices.map((m) => <option key={m.id} value={m.id}>{m.display_name}</option>)}</Select>}</Field>
          <Field label={t('nutrition.meal')}>{(id) => <Select id={id} value={v.meal} onChange={(e) => setV({ ...v, meal: e.target.value })}>{MEALS.map((m) => <option key={m} value={m}>{MEAL_META[m].label}</option>)}</Select>}</Field>
          <Field label={t('nutrition.date')}>{(id) => <Input id={id} type="date" value={v.logged_on} onChange={(e) => setV({ ...v, logged_on: e.target.value })} />}</Field>
        </div>
        <div className="grid grid-cols-4 gap-3">
          <Field label={t('nutrition.calories')}>{(id) => <Input id={id} type="number" min="0" value={v.calories} onChange={(e) => setV({ ...v, calories: e.target.value })} placeholder="320" />}</Field>
          <Field label={t('nutrition.protein')}>{(id) => <Input id={id} type="number" min="0" inputMode="decimal" step="0.1" value={v.protein_g} onChange={(e) => setV({ ...v, protein_g: e.target.value })} placeholder="12" />}</Field>
          <Field label={t('nutrition.carbs')}>{(id) => <Input id={id} type="number" min="0" inputMode="decimal" step="0.1" value={v.carbs_g} onChange={(e) => setV({ ...v, carbs_g: e.target.value })} placeholder="45" />}</Field>
          <Field label={t('nutrition.fat')}>{(id) => <Input id={id} type="number" min="0" inputMode="decimal" step="0.1" value={v.fat_g} onChange={(e) => setV({ ...v, fat_g: e.target.value })} placeholder="8" />}</Field>
        </div>
        <Field label={t('nutrition.waterMl')} hint={t('nutritionView.optional')}>{(id) => <Input id={id} type="number" min="0" value={v.water_ml} onChange={(e) => setV({ ...v, water_ml: e.target.value })} placeholder="250" />}</Field>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>{t('nutrition.cancel')}</Button>
          <Button type="submit" loading={saving} disabled={!v.item.trim()}>{t('nutritionView.log')}</Button>
        </div>
      </form>
    </Modal>
  );
}
