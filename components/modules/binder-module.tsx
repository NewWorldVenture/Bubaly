'use client';

import { useMemo, useState } from 'react';
import { FolderLock, Plus, Trash2, Eye, EyeOff, Pencil } from 'lucide-react';
import { useApp } from '@/components/app/app-context';
import { useRealtimeQuery } from '@/lib/hooks/use-realtime-query';
import { createClient } from '@/lib/supabase/client';
import { describeDbError, wroteNoRows } from '@/lib/supabase/errors';
import { useToast } from '@/components/ui/toast';
import { Modal } from '@/components/ui/modal';
import { Input, Textarea, Field, Select } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { SkeletonList, ErrorState, EmptyState } from '@/components/ui/states';
import { AiInsight } from '@/components/ai/ai-insight';
import { BINDER_CATEGORIES, binderCategoryLabel, maskValue, groupByCategory, type InfoLike } from '@/lib/home/binder';
import type { Tables } from '@/lib/database.types';
import { useTranslations } from '@/components/i18n/locale-provider';
import { isManager } from '@/lib/constants/roles';

type Info = Tables<'household_info'>;
const blank = () => ({ id: '', category: 'wifi', label: '', value: '', note: '', is_sensitive: false });

export function BinderModule() {
  const t = useTranslations();
  const { familyId, userId, role } = useApp();
  const { success, error: toastError } = useToast();

  const { data: items, loading, error, refresh } = useRealtimeQuery<Info>({
    table: 'household_info', familyId, deps: [familyId],
    fetcher: (sb) => sb.from('household_info').select('*').eq('family_id', familyId).order('category').order('sort'),
  });

  const [saving, setSaving] = useState(false);

  const [form, setForm] = useState<ReturnType<typeof blank> | null>(null);
  const [revealed, setRevealed] = useState<Set<string>>(new Set());
  const groups = useMemo(() => groupByCategory((items ?? []) as (Info & InfoLike)[]), [items]);

  function toggleReveal(id: string) {
    setRevealed((r) => { const n = new Set(r); n.has(id) ? n.delete(id) : n.add(id); return n; });
  }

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
      // Said out loud: an Add that does nothing reads as a broken button.
      if (!form.label.trim()) return toastError(t('binderModule.enterALabel'));
      const row = { category: form.category, label: form.label.trim(), value: form.value.trim() || null, note: form.note.trim() || null, is_sensitive: form.is_sensitive };
      const supabase = createClient();
      // Under RLS a refused row comes back with no error and zero rows, which this used to report as done. Audit C1-S9-85.
      const { data: saved, error } = form.id
        ? await supabase.from('household_info').update(row).eq('id', form.id).eq('family_id', familyId).select('id')
        : await supabase.from('household_info').insert({ ...row, family_id: familyId, created_by: userId }).select('id');
      if (error) return toastError(describeDbError(error));
      if (wroteNoRows(saved)) return toastError(t('errors.thatChangeWasNotSaved'));
      success(form.id ? 'Updated' : 'Saved'); setForm(null);
      // `household_info` is not in the realtime publication, so nothing else
      // re-reads the list: without this the entry shows only on reload.
      await refresh();
    } finally {
      setSaving(false);
    }
  }
  async function remove(id: string) {
    if (!confirm(t('binderModule.deleteThisEntry'))) return;
    const { data: removed, error } = await createClient().from('household_info').delete().eq('id', id).eq('family_id', familyId).select('id');
    if (error) toastError(describeDbError(error)); else if (wroteNoRows(removed)) toastError(t('errors.thatChangeWasNotSaved')); else success(t('binderModule.deleted'));
    // Re-read either way (no realtime on this table): a deleted entry leaves the
    // screen, and one somebody else already removed stops being offered.
    await refresh();
  }
  function edit(i: Info) {
    setForm({ id: i.id, category: i.category, label: i.label, value: i.value ?? '', note: i.note ?? '', is_sensitive: i.is_sensitive });
  }

  if (loading) return <SkeletonList />;
  if (error) return <ErrorState message={t('binderModule.couldNotLoadHouseholdBinder')} onRetry={refresh} />;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-base font-semibold"><FolderLock className="h-4 w-4 text-brand-text" /> {t('binder.householdBinder')}</h1>
          <p className="text-xs text-muted">{t('binder.yourDigitalCommandCenterWiFi')}</p>
        </div>
        <div className="flex items-center gap-2">
          <AiInsight kind="binder" iconOnly />
          <Button onClick={() => setForm(blank())}><Plus className="h-4 w-4" /> {t('binder.addEntry')}</Button>
        </div>
      </div>

      {groups.length === 0 ? (
        <EmptyState icon={FolderLock} title={t('binder.yourBinderIsEmpty')} description={t('binderModule.addTheThingsEveryoneForgets')} />
      ) : groups.map((g) => (
        <div key={g.category}>
          <h4 className="mb-2 text-sm font-semibold">{binderCategoryLabel(g.category)}</h4>
          <div className="space-y-2">
            {g.items.map((i) => {
              const show = !i.is_sensitive || revealed.has(i.id);
              return (
                <div key={i.id} className="flex items-start justify-between gap-3 rounded-xl border border-border bg-surface/40 p-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">{i.label}</p>
                    {i.value && <p className="font-mono text-sm text-fg/90">{show ? i.value : maskValue(i.value)}</p>}
                    {i.note && <p className="mt-0.5 text-xs text-muted">{i.note}</p>}
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {i.is_sensitive && i.value && <button onClick={() => toggleReveal(i.id)} className="text-muted hover:text-fg" aria-label={t('binder.reveal')}>{show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}</button>}
                    <button onClick={() => edit(i)} className="text-muted hover:text-fg" aria-label={t('binder.edit')}><Pencil className="h-4 w-4" /></button>
                    <button onClick={() => remove(i.id)} className="text-muted hover:text-danger" aria-label={t('binder.delete')}><Trash2 className="h-4 w-4" /></button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ))}

      {form && (
        <Modal open onClose={() => setForm(null)} title={form.id ? t('dialogTitle.editEntry') : t('dialogTitle.addEntry')}>
          <form onSubmit={save} className="space-y-3">
            <Field label={t('binder.category')}>{(id) => <Select id={id} value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>{BINDER_CATEGORIES.map((c) => <option key={c} value={c}>{binderCategoryLabel(c)}</option>)}</Select>}</Field>
            <Field label={t('binder.label')}>{(id) => <Input id={id} value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} placeholder={t('binder.wiFiPasswordAlarmCode')} />}</Field>
            <Field label={t('binder.value')}>{(id) => <Input id={id} value={form.value} onChange={(e) => setForm({ ...form, value: e.target.value })} />}</Field>
            <Field label={t('binder.note')}>{(id) => <Textarea id={id} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder={t('binder.whereWhoHow')} />}</Field>
            {/* 0408: only a manager may write a sensitive row; anyone else's would be refused. */}
            {isManager(role) && <label className="flex items-center gap-2 text-sm text-muted"><input type="checkbox" checked={form.is_sensitive} onChange={(e) => setForm({ ...form, is_sensitive: e.target.checked })} className="h-4 w-4 accent-[var(--brand)]" /> {t('binder.sensitiveMaskByDefault')}</label>}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setForm(null)}>{t('binder.cancel')}</Button>
              <Button type="submit" loading={saving}>{form.id ? 'Save' : 'Add'}</Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
