'use client';

import { useMemo, useState } from 'react';
import { Syringe, Plus, Pencil, Trash2, CalendarClock } from 'lucide-react';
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
import { useFormat, useFamilyCalendarToday } from '@/components/i18n/use-format';
import { COMMON_VACCINES, sortByDateGiven, dueImmunizations, dueStatus, daysUntilDue } from '@/lib/health/immunizations';
import type { Tables } from '@/lib/database.types';
import { useTranslations } from '@/components/i18n/locale-provider';

type Immunization = Tables<'immunizations'>;

const blank = () => ({ id: '', member_id: '', vaccine: '', dose_label: '', date_given: '', next_due_date: '', provider_name: '', lot_number: '', notes: '' });

// A vaccination record is kept for years: a date without its year (the default
// pattern is "Sun, Jun 1") does not say which June.
const DATE_WITH_YEAR = 'MMM d, yyyy';

const STATUS_STYLE: Record<string, string> = {
  overdue: 'text-rose-300 bg-rose-500/15',
  due_soon: 'text-amber-300 bg-amber-500/15',
  upcoming: 'text-blue-300 bg-blue-500/15',
};

export function ImmunizationsModule({ title = 'Immunizations' }: { title?: string }) {
  // Date-only helpers read local calendar fields: give them the FAMILY's day (TIME-003).
  const familyToday = useFamilyCalendarToday();
  const { fmtDate } = useFormat();
  const t = useTranslations();
  const { familyId, userId, members, role } = useApp();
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

  const { data: shots, loading, error, refresh } = useRealtimeQuery<Immunization>({
    table: 'immunizations', familyId, deps: [familyId],
    fetcher: (sb) => sb.from('immunizations').select('*').eq('family_id', familyId),
  });

  const [saving, setSaving] = useState(false);

  const [memberFilter, setMemberFilter] = useState('all');
  const [form, setForm] = useState<ReturnType<typeof blank> | null>(null);

  // The rows this viewer reads (the held 0506, lib/health/record-scope.ts): a
  // parent or adult the household's; anyone else the vaccinations about
  // themselves and the ones they recorded. Released, 0481 still hands a teen or
  // child every member's lot numbers and notes, and a caregiver only their own;
  // the screen shows the same rows either way, before the doses due are counted.
  const readable = useMemo(() => {
    const all = shots ?? [];
    if (canEdit) return all;
    const own = new Set(filterMembers.map((m) => m.id));
    return all.filter((s) => (s.member_id != null && own.has(s.member_id)) || (s.created_by != null && s.created_by === userId));
  }, [shots, canEdit, filterMembers, userId]);

  const scoped = useMemo(() => {
    let list = readable;
    if (memberFilter !== 'all') list = list.filter((s) => s.member_id === memberFilter);
    return sortByDateGiven(list);
  }, [readable, memberFilter]);
  // The FAMILY's day decides which doses are within 90 days, as it decides the
  // day count shown beside each: left to the device's clock, the two disagreed.
  const due = useMemo(() => dueImmunizations(scoped, 90, familyToday), [scoped, familyToday]);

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
      // `required` lets a name of only spaces through; say so, rather than do nothing.
      if (!form.vaccine.trim()) return toastError(t('medicationsModule.nameIsRequired'));
      const supabase = createClient();
      const row = {
        member_id: form.member_id || null,
        vaccine: form.vaccine.trim(),
        dose_label: form.dose_label.trim() || null,
        date_given: form.date_given || null,
        next_due_date: form.next_due_date || null,
        provider_name: form.provider_name.trim() || null,
        lot_number: form.lot_number.trim() || null,
        notes: form.notes.trim() || null,
      };
      // The SAME reasoning as `remove` below, which is the point worth recording:
      // that fix landed on the DELETE and stopped one line short of the UPDATE in
      // the same function. RLS filters both identically — 0430 makes this a Rule B
      // table, a record of medical fact its subject may not rewrite — so an edit a
      // member is not allowed to make comes back `error: null` with nothing
      // changed, and "Record updated" was the answer either way. The family_id
      // predicate bounds it to one household; `.select('id')` makes the empty
      // result an answer. An INSERT needs neither: RLS REFUSES an insert with an
      // error rather than filtering it away.
      const { data, error } = form.id
        ? await supabase.from('immunizations').update(row).eq('id', form.id).eq('family_id', familyId).select('id')
        : await supabase.from('immunizations').insert({ ...row, family_id: familyId, created_by: userId }).select('id');
      if (error) return toastError(describeDbError(error));
      if (wroteNoRows(data)) return toastError(t('errors.thatChangeWasNotSaved'));
      success(form.id ? t('immunizationsModule.recordUpdated') : t('immunizationsModule.immunizationAdded'));
      setForm(null);
      // immunizations is not published to realtime: without this the list kept
      // the old record, or missed the new one, until the page was reloaded.
      void refresh();
    } finally {
      setSaving(false);
    }
  }

  async function remove(id: string) {
    if (!confirm(t('immunizationsModule.deleteThisImmunizationRecord'))) return;
    // `.select('id')` is the whole point: RLS filters a DELETE rather than
    // refusing it, so a row this member may not remove comes back as
    // `error: null` with nothing deleted. 0430 makes immunizations a Rule B
    // table — a record of medical fact, which its SUBJECT may not erase — so
    // that is a live outcome for a child pressing this button, and reporting it
    // as "Deleted" told them their record was gone when it was not.
    const { data, error } = await createClient().from('immunizations').delete()
      .eq('id', id).eq('family_id', familyId).select('id');
    if (error) { toastError(describeDbError(error)); return; }
    if (wroteNoRows(data)) { toastError(t('errors.thatChangeWasNotSaved')); return; }
    success(t('immunizationsModule.deleted'));
    // Not published to realtime either way: the deleted record stayed listed.
    void refresh();
  }

  function edit(s: Immunization) {
    setForm({
      id: s.id, member_id: s.member_id ?? '', vaccine: s.vaccine, dose_label: s.dose_label ?? '',
      date_given: s.date_given ?? '', next_due_date: s.next_due_date ?? '', provider_name: s.provider_name ?? '',
      lot_number: s.lot_number ?? '', notes: s.notes ?? '',
    });
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="flex items-center gap-2 text-base font-semibold"><Syringe className="h-4 w-4 text-brand-text" /> {title}</h3>
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
          {filterMembers.length > 0 && (
            <select value={memberFilter} onChange={(e) => setMemberFilter(e.target.value)} aria-label={t('immunizations.familyMember')} className="h-9 min-w-0 max-w-full rounded-lg border border-border bg-surface px-2 text-sm">
              <option value="all">{t('immunizations.everyone')}</option>
              {filterMembers.map((m) => <option key={m.id} value={m.id}>{m.display_name}</option>)}
            </select>
          )}
          {canEdit && <Button size="sm" onClick={() => setForm(blank())}><Plus className="h-4 w-4" /> Add</Button>}
        </div>
      </div>

      {due.length > 0 && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3">
          <p className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-amber-300"><CalendarClock className="h-3.5 w-3.5" /> {t('immunizations.dosesComingDue')}</p>
          <ul className="space-y-1 text-sm">
            {due.slice(0, 4).map((s) => {
              const d = daysUntilDue(s, familyToday)!;
              return <li key={s.id} className="flex items-center gap-2"><span className="font-medium">{s.vaccine}</span><span className="text-xs text-muted">{d < 0 ? `${-d}d overdue` : d === 0 ? 'today' : `in ${d}d`} · {fmtDate(s.next_due_date!, DATE_WITH_YEAR)}</span></li>;
            })}
          </ul>
        </div>
      )}

      {loading ? (
        <SkeletonList />
      ) : error ? (
        <ErrorState message={t('immunizationsModule.couldNotLoadImmunizationRecords')} onRetry={refresh} />
      ) : scoped.length === 0 ? (
        // "No immunizations recorded" is true only for a reader who sees the household's.
        canEdit
          ? <EmptyState icon={Syringe} title={t('immunizations.noImmunizationsRecorded')} description={t('immunizationsModule.trackVaccinesAndNextDue')} />
          : <EmptyState icon={Syringe} title={t('immunizationsModule.noneOfYours')} description={t('immunizationsModule.onlyYourOwn')} />
      ) : (
        <>
        {!canEdit && <p className="text-xs text-muted">{t('immunizationsModule.onlyYourOwn')}</p>}
        <ul className="space-y-2">
          {scoped.map((s) => {
            const who = s.member_id ? memberById.get(s.member_id) : undefined;
            const status = dueStatus(s, familyToday);
            return (
              <li key={s.id} className="rounded-2xl border border-border bg-surface/40 p-4">
                <div className="flex items-start gap-3">
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-elevated text-lg">💉</span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="truncate font-semibold">{s.vaccine}{s.dose_label ? <span className="ml-1 text-xs font-normal text-muted">· {s.dose_label}</span> : null}</p>
                      {status !== 'none' && <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${STATUS_STYLE[status]}`}>{status === 'overdue' ? 'Overdue' : status === 'due_soon' ? 'Due soon' : 'Upcoming dose'}</span>}
                    </div>
                    <p className="mt-0.5 text-xs text-muted">
                      {s.date_given ? `Given ${fmtDate(s.date_given, DATE_WITH_YEAR)}` : 'Date not set'}{s.next_due_date ? ` · Next ${fmtDate(s.next_due_date, DATE_WITH_YEAR)}` : ''}{who ? ` · ${who.display_name}` : ''}{s.provider_name ? ` · ${s.provider_name}` : ''}
                    </p>
                    {(s.lot_number || s.notes) && <p className="mt-1 text-sm text-muted">{[s.lot_number ? `Lot ${s.lot_number}` : '', s.notes].filter(Boolean).join(' · ')}</p>}
                  </div>
                  {who && <Avatar name={who.display_name} color={who.color} size={28} />}
                  {canEdit && (
                    <div className="flex shrink-0 gap-1">
                      <button aria-label={t('a11y.edit')} onClick={() => edit(s)} className="rounded-lg p-1.5 text-muted hover:bg-elevated hover:text-fg"><Pencil className="h-4 w-4" /></button>
                      <button aria-label={t('a11y.delete')} onClick={() => remove(s.id)} className="rounded-lg p-1.5 text-muted hover:bg-elevated hover:text-danger"><Trash2 className="h-4 w-4" /></button>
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
        <Modal open onClose={() => setForm(null)} title={form.id ? t('dialogTitle.editImmunization') : t('dialogTitle.addImmunization')}>
          <form onSubmit={save} className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('immunizations.vaccine')} required>{(id) => (
                <Select id={id} value={COMMON_VACCINES.includes(form.vaccine) ? form.vaccine : 'Other'} onChange={(e) => setForm({ ...form, vaccine: e.target.value === 'Other' ? '' : e.target.value })}>
                  {COMMON_VACCINES.map((v) => <option key={v} value={v}>{v}</option>)}
                </Select>
              )}</Field>
              <Field label={t('immunizations.familyMember')}>{(id) => (
                <Select id={id} value={form.member_id} onChange={(e) => setForm({ ...form, member_id: e.target.value })}>
                  <option value="">{t('immunizations.select')}</option>
                  {members.map((m) => <option key={m.id} value={m.id}>{m.display_name}</option>)}
                </Select>
              )}</Field>
            </div>
            {!COMMON_VACCINES.includes(form.vaccine) && (
              <Field label={t('immunizations.vaccineName')} required>{(id) => <Input id={id} value={form.vaccine} onChange={(e) => setForm({ ...form, vaccine: e.target.value })} placeholder={t('immunizations.eGTyphoid')} required />}</Field>
            )}
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('immunizations.dose')}>{(id) => <Input id={id} value={form.dose_label} onChange={(e) => setForm({ ...form, dose_label: e.target.value })} placeholder={t('immunizations.dose1Booster')} />}</Field>
              <Field label={t('immunizations.provider')}>{(id) => <Input id={id} value={form.provider_name} onChange={(e) => setForm({ ...form, provider_name: e.target.value })} />}</Field>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('immunizations.dateGiven')}>{(id) => <Input id={id} type="date" value={form.date_given} onChange={(e) => setForm({ ...form, date_given: e.target.value })} />}</Field>
              <Field label={t('immunizations.nextDoseDue')}>{(id) => <Input id={id} type="date" value={form.next_due_date} onChange={(e) => setForm({ ...form, next_due_date: e.target.value })} />}</Field>
            </div>
            <Field label={t('immunizations.lotNumber')}>{(id) => <Input id={id} value={form.lot_number} onChange={(e) => setForm({ ...form, lot_number: e.target.value })} />}</Field>
            <Field label={t('immunizations.notes')}>{(id) => <Textarea id={id} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} rows={2} />}</Field>
            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="ghost" onClick={() => setForm(null)}>{t('immunizations.cancel')}</Button>
              <Button type="submit" loading={saving}>{form.id ? 'Save' : 'Add'}</Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
