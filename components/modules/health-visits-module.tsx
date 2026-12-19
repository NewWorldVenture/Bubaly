'use client';

import { useMemo, useState } from 'react';
import { Stethoscope, Plus, Pencil, Trash2, CalendarClock, MapPin, AlertCircle } from 'lucide-react';
import { useApp } from '@/components/app/app-context';
import { isManager } from '@/lib/constants/roles';
import { useRealtimeQuery } from '@/lib/hooks/use-realtime-query';
import { createClient } from '@/lib/supabase/client';
import { describeDbError, wroteNoRows } from '@/lib/supabase/errors';
import { useToast } from '@/components/ui/toast';
import { Modal } from '@/components/ui/modal';
import { Input, Textarea, Field, Select } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Avatar } from '@/components/ui/avatar';
import { ErrorState, SkeletonList, EmptyState } from '@/components/ui/states';
import { VISIT_KINDS, visitKindMeta, sortByVisitDate, upcomingFollowUps, daysUntilFollowUp, type VisitKind } from '@/lib/health/visits';
import type { Tables } from '@/lib/database.types';
import { useTranslations } from '@/components/i18n/locale-provider';
import { useFormat, useFamilyCalendarToday } from '@/components/i18n/use-format';
import { todayInZone } from '@/lib/schedule/zoned';

type Visit = Tables<'health_visits'>;

const blank = (kind: VisitKind, tz: string) => ({ id: '', member_id: '', kind, title: '', provider_name: '', location: '', visit_date: todayInZone(tz), reason: '', outcome: '', follow_up_date: '', cost: '' });

export function HealthVisitsModule({ defaultKind, title = 'Visits & History', lockKind = false }: {
  defaultKind?: VisitKind; title?: string; lockKind?: boolean;
}) {
  // Date-only helpers read local calendar fields: give them the FAMILY's day (TIME-003).
  const familyToday = useFamilyCalendarToday();
  const t = useTranslations();
  const { fmtDate, fmtMoney } = useFormat();
  const { familyId, userId, members, family, role } = useApp();
  // 0414 makes the database refuse a non-manager write on this table. The
  // controls follow it, the way medications-module.tsx already does — a button
  // that renders and then fails is worse than one that was never offered.
  const canEdit = isManager(role);
  // Whom the filter offers. A manager reads everyone's records; anyone else
  // reads their own, which is all the held 0506 lets them see.
  const filterMembers = useMemo(
    () => (canEdit ? members : members.filter((m) => m.user_id === userId)),
    [canEdit, members, userId],
  );
  const { success, error: toastError } = useToast();
  const memberById = useMemo(() => new Map(members.map((m) => [m.id, m])), [members]);

  const { data: visits, loading, error, refresh } = useRealtimeQuery<Visit>({
    table: 'health_visits', familyId, deps: [familyId],
    fetcher: (sb) => sb.from('health_visits').select('*').eq('family_id', familyId),
  });

  const [saving, setSaving] = useState(false);

  const [memberFilter, setMemberFilter] = useState('all');
  const [form, setForm] = useState<ReturnType<typeof blank> | null>(null);

  // The rows this viewer reads (the held 0506, lib/health/record-scope.ts): a
  // parent or adult the household's; anyone else the visits about themselves
  // and the ones they recorded. Released, 0481 still hands a teen or child
  // every member's reasons and outcomes, and a caregiver only their own; the
  // screen shows the same rows either way, before the follow-ups are counted.
  const readable = useMemo(() => {
    const all = visits ?? [];
    if (canEdit) return all;
    const own = new Set(filterMembers.map((m) => m.id));
    return all.filter((v) => (v.member_id != null && own.has(v.member_id)) || (v.created_by != null && v.created_by === userId));
  }, [visits, canEdit, filterMembers, userId]);

  const scoped = useMemo(() => {
    let list = readable;
    if (defaultKind) list = list.filter((v) => v.kind === defaultKind);
    if (memberFilter !== 'all') list = list.filter((v) => v.member_id === memberFilter);
    return sortByVisitDate(list);
  }, [readable, defaultKind, memberFilter]);

  // The window is counted from the family's day, the same day the count beside
  // each follow-up is read from: a phone a day behind must not drop one.
  const followUps = useMemo(() => upcomingFollowUps(scoped, 90, familyToday), [scoped, familyToday]);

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
      if (!form?.title.trim()) return;
      const supabase = createClient();
      const row = {
        member_id: form.member_id || null,
        kind: form.kind,
        title: form.title.trim(),
        provider_name: form.provider_name.trim() || null,
        location: form.location.trim() || null,
        visit_date: form.visit_date,
        reason: form.reason.trim() || null,
        outcome: form.outcome.trim() || null,
        follow_up_date: form.follow_up_date || null,
        cost_cents: form.cost ? Math.round(parseFloat(form.cost) * 100) : null,
      };
      // See immunizations-module: the earlier fix reached the DELETE below and not
      // this UPDATE, and RLS filters the two the same way. 0430 gives health_visits
      // the same Rule B treatment, so a blocked edit answered `error: null` and was
      // reported as saved.
      const { data, error } = form.id
        ? await supabase.from('health_visits').update(row).eq('id', form.id).eq('family_id', familyId).select('id')
        : await supabase.from('health_visits').insert({ ...row, family_id: familyId, created_by: userId }).select('id');
      if (error) return toastError(describeDbError(error));
      if (wroteNoRows(data)) return toastError(t('errors.thatChangeWasNotSaved'));
      // health_visits is not a realtime table: nothing re-reads this list unless
      // we do, and "Visit added" over a list without the visit reads as a lie.
      await refresh();
      success(form.id ? t('healthVisitsModule.visitUpdated') : t('healthVisitsModule.visitAdded'));
      setForm(null);
    } finally {
      setSaving(false);
    }
  }

  async function remove(id: string) {
    if (!confirm(t('healthVisitsModule.deleteThisVisitRecord'))) return;
    // See immunizations-module: RLS filters a DELETE instead of refusing it, so
    // without `.select('id')` a blocked removal is indistinguishable from a
    // successful one. 0430 gives health_visits the same Rule B treatment.
    const { data, error } = await createClient().from('health_visits').delete()
      .eq('id', id).eq('family_id', familyId).select('id');
    if (error) { toastError(describeDbError(error)); return; }
    if (wroteNoRows(data)) { toastError(t('errors.thatChangeWasNotSaved')); return; }
    await refresh();
    success(t('healthVisitsModule.visitDeleted'));
  }

  function edit(v: Visit) {
    setForm({
      id: v.id, member_id: v.member_id ?? '', kind: v.kind as VisitKind, title: v.title,
      provider_name: v.provider_name ?? '', location: v.location ?? '', visit_date: v.visit_date,
      reason: v.reason ?? '', outcome: v.outcome ?? '', follow_up_date: v.follow_up_date ?? '',
      cost: v.cost_cents != null ? (v.cost_cents / 100).toString() : '',
    });
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="flex items-center gap-2 text-base font-semibold"><Stethoscope className="h-4 w-4 text-brand-text" /> {title}</h3>
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
          {filterMembers.length > 0 && (
            <select value={memberFilter} onChange={(e) => setMemberFilter(e.target.value)} aria-label={t('healthVisits.familyMember')} className="h-9 min-w-0 max-w-full rounded-lg border border-border bg-surface px-2 text-sm">
              <option value="all">{t('healthVisits.everyone')}</option>
              {filterMembers.map((m) => <option key={m.id} value={m.id}>{m.display_name}</option>)}
            </select>
          )}
          {canEdit && <Button size="sm" onClick={() => setForm(blank(defaultKind ?? 'medical', family?.timezone ?? 'UTC'))}><Plus className="h-4 w-4" /> {t('healthVisits.addVisit')}</Button>}
        </div>
      </div>

      {followUps.length > 0 && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3">
          <p className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-amber-300"><CalendarClock className="h-3.5 w-3.5" /> {t('healthVisits.upcomingFollowUps')}</p>
          <ul className="space-y-1 text-sm">
            {followUps.slice(0, 4).map((v) => {
              const d = daysUntilFollowUp(v, familyToday)!;
              return <li key={v.id} className="flex items-center gap-2"><span className="font-medium">{v.title}</span><span className="text-xs text-muted">{d < 0 ? `${-d}d overdue` : d === 0 ? 'today' : `in ${d}d`} · {fmtDate(v.follow_up_date!)}</span></li>;
            })}
          </ul>
        </div>
      )}

      {loading ? (
        <SkeletonList />
      ) : error ? (
        <ErrorState message={t('healthVisitsModule.couldNotLoadHealthVisits')} onRetry={refresh} />
      ) : scoped.length === 0 ? (
        // "No visits logged" is true only for a reader who sees the household's.
        canEdit
          ? <EmptyState icon={Stethoscope} title={t('healthVisits.noVisitsLogged')} description={t('healthVisitsModule.addADoctorDentistOr')} />
          : <EmptyState icon={Stethoscope} title={t('healthVisitsModule.noneOfYours')} description={t('healthVisitsModule.onlyYourOwn')} />
      ) : (
        <>
        {!canEdit && <p className="text-xs text-muted">{t('healthVisitsModule.onlyYourOwn')}</p>}
        <ul className="space-y-2">
          {scoped.map((v) => {
            const meta = visitKindMeta(v.kind);
            const who = v.member_id ? memberById.get(v.member_id) : undefined;
            return (
              <li key={v.id} className="rounded-2xl border border-border bg-surface/40 p-4">
                <div className="flex items-start gap-3">
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-elevated text-lg">{meta.icon}</span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <p className="truncate font-semibold">{v.title}</p>
                      <span className="shrink-0 rounded-full bg-elevated px-2 py-0.5 text-[10px] uppercase tracking-wide text-muted">{meta.label}</span>
                    </div>
                    <p className="mt-0.5 text-xs text-muted">{fmtDate(v.visit_date)}{v.provider_name ? ` · ${v.provider_name}` : ''}{who ? ` · ${who.display_name}` : ''}</p>
                    {v.reason && <p className="mt-1 text-sm">{v.reason}</p>}
                    {v.outcome && <p className="mt-1 text-sm text-muted">{v.outcome}</p>}
                    <div className="mt-1 flex flex-wrap gap-3 text-xs text-muted">
                      {v.location && <span className="flex items-center gap-1"><MapPin className="h-3 w-3" />{v.location}</span>}
                      {v.follow_up_date && <span className="flex items-center gap-1 text-amber-300"><CalendarClock className="h-3 w-3" />Follow-up {fmtDate(v.follow_up_date)}</span>}
                      {v.cost_cents != null && <span>{fmtMoney(v.cost_cents)}</span>}
                    </div>
                  </div>
                  {who && <Avatar name={who.display_name} color={who.color} size={28} />}
                  {canEdit && (
                    <div className="flex shrink-0 gap-1">
                      <button aria-label={t('a11y.edit')} onClick={() => edit(v)} className="rounded-lg p-1.5 text-muted hover:bg-elevated hover:text-fg"><Pencil className="h-4 w-4" /></button>
                      <button aria-label={t('a11y.delete')} onClick={() => remove(v.id)} className="rounded-lg p-1.5 text-muted hover:bg-elevated hover:text-danger"><Trash2 className="h-4 w-4" /></button>
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
        </>
      )}

      {form && (
        <Modal open onClose={() => setForm(null)} title={form.id ? t('dialogTitle.editVisit') : t('dialogTitle.addVisit')}>
          <form onSubmit={save} className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              {!lockKind && (
                <Field label={t('healthVisits.type')}>{(id) => (
                  <Select id={id} value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as VisitKind })}>
                    {VISIT_KINDS.map((k) => <option key={k.id} value={k.id}>{k.icon} {k.label}</option>)}
                  </Select>
                )}</Field>
              )}
              <Field label={t('healthVisits.familyMember')}>{(id) => (
                <Select id={id} value={form.member_id} onChange={(e) => setForm({ ...form, member_id: e.target.value })}>
                  <option value="">{t('healthVisits.select')}</option>
                  {members.map((m) => <option key={m.id} value={m.id}>{m.display_name}</option>)}
                </Select>
              )}</Field>
            </div>
            <Field label={t('healthVisits.title')} required>{(id) => <Input id={id} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder={t('healthVisits.eGAnnualCheckupCleaningFlu')} required />}</Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('healthVisits.date')}>{(id) => <Input id={id} type="date" value={form.visit_date} onChange={(e) => setForm({ ...form, visit_date: e.target.value })} />}</Field>
              <Field label={t('healthVisits.followUpDate')}>{(id) => <Input id={id} type="date" value={form.follow_up_date} onChange={(e) => setForm({ ...form, follow_up_date: e.target.value })} />}</Field>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('healthVisits.provider')}>{(id) => <Input id={id} value={form.provider_name} onChange={(e) => setForm({ ...form, provider_name: e.target.value })} placeholder={t('healthVisits.drClinic')} />}</Field>
              <Field label={t('healthVisits.location')}>{(id) => <Input id={id} value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} />}</Field>
            </div>
            <Field label={t('healthVisits.reasonVisitFor')}>{(id) => <Input id={id} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} />}</Field>
            <Field label={t('healthVisits.outcomeNotes')}>{(id) => <Textarea id={id} value={form.outcome} onChange={(e) => setForm({ ...form, outcome: e.target.value })} rows={3} />}</Field>
            <Field label={t('healthVisits.cost')}>{(id) => <Input id={id} type="number" inputMode="decimal" step="0.01" min="0" value={form.cost} onChange={(e) => setForm({ ...form, cost: e.target.value })} />}</Field>
            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="ghost" onClick={() => setForm(null)}>{t('healthVisits.cancel')}</Button>
              <Button type="submit" loading={saving}>{form.id ? 'Save' : 'Add visit'}</Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}

