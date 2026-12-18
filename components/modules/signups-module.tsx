'use client';

import { useMemo, useRef, useState } from 'react';
import {
  CalendarClock, Plus, Pencil, Trash2, AlertTriangle, Clock, ExternalLink,
  DollarSign, Check,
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
  groupByUrgency, opportunityStats, daysToDeadline, isMissed,
  OPPORTUNITY_STATUS_LABELS, URGENCY_BUCKET_LABELS,
  type OpportunityLike, type UrgencyBucket,
} from '@/lib/opportunities/deadlines';
import type { Tables, OpportunityStatus } from '@/lib/database.types';
import { useTranslations } from '@/components/i18n/locale-provider';
import { useFamilyClock, useFormat } from '@/components/i18n/use-format';
import { useConfirm } from '@/components/ui/confirm';
import { safeWebLink } from '@/lib/utils/safe-link';

type Opportunity = Tables<'opportunities'>;

const CATEGORIES = ['camp', 'school', 'sports', 'activity', 'class', 'other'];
const BUCKET_ORDER: UrgencyBucket[] = ['missed', 'closing_soon', 'upcoming', 'no_deadline', 'done'];
const BUCKET_ACCENT: Record<UrgencyBucket, string> = {
  missed: 'text-rose-400', closing_soon: 'text-amber-400', upcoming: 'text-sky-400',
  no_deadline: 'text-muted', done: 'text-emerald-400',
};
const STATUS_STYLES: Record<OpportunityStatus, string> = {
  interested: 'text-slate-300 bg-slate-500/10 border-slate-500/30',
  registered: 'text-emerald-300 bg-emerald-500/10 border-emerald-500/30',
  waitlisted: 'text-amber-300 bg-amber-500/10 border-amber-500/30',
  passed: 'text-muted bg-slate-500/10 border-slate-500/30',
  missed: 'text-rose-300 bg-rose-500/10 border-rose-500/30',
};

const blank = {
  id: '', member_id: '', title: '', category: 'camp', url: '', cost: '',
  opens_at: '', deadline: '', status: 'interested' as OpportunityStatus, notes: '',
};

export function SignupsModule() {
  const format = useFormat();
  const clock = useFamilyClock();
  const t = useTranslations();
  const askConfirm = useConfirm();
  const { familyId, userId, members, role } = useApp();
  const { success, error: toastError } = useToast();
  const canEdit = isManager(role);

  const [showDone, setShowDone] = useState(false);
  const [memberFilter, setMemberFilter] = useState('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState(blank);
  const [saving, setSaving] = useState(false);
  // A second tap lands before React re-renders the disabled button: this is
  // what stops it saving the signup twice.
  const savingRef = useRef(false);

  const { data: opps, loading, error, refresh } = useRealtimeQuery<Opportunity>({
    table: 'opportunities', familyId, deps: [familyId],
    fetcher: (sb) => sb.from('opportunities').select('*').eq('family_id', familyId).order('deadline', { nullsFirst: false }),
  });

  const memberName = (id: string | null) => members.find((m) => m.id === id)?.display_name ?? null;
  // The FAMILY's today (TIME-003), not the phone's.
  const tk = clock.todayKey();

  const visible = useMemo(() => {
    let list = opps ?? [];
    if (memberFilter !== 'all') list = list.filter((o) => o.member_id === memberFilter);
    return list;
  }, [opps, memberFilter]);

  const stats = useMemo(() => opportunityStats(visible as OpportunityLike[], tk), [visible, tk]);
  const grouped = useMemo(() => groupByUrgency(visible as OpportunityLike[], tk), [visible, tk]);
  const oppById = useMemo(() => new Map((opps ?? []).map((o) => [o.id, o])), [opps]);

  function openNew() { setForm({ ...blank }); setModalOpen(true); }
  function openEdit(o: Opportunity) {
    setForm({
      id: o.id, member_id: o.member_id ?? '', title: o.title, category: o.category ?? 'other',
      url: o.url ?? '', cost: o.cost != null ? String(o.cost) : '', opens_at: o.opens_at ?? '',
      deadline: o.deadline ?? '', status: o.status, notes: o.notes ?? '',
    });
    setModalOpen(true);
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!form.title.trim()) { toastError(t('signupsModule.titleIsRequired')); return; }
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    const sb = createClient();
    const fields = {
      member_id: form.member_id || null,
      title: form.title.trim(),
      category: form.category || null,
      url: form.url.trim() || null,
      cost: form.cost ? Number(form.cost) : null,
      opens_at: form.opens_at || null,
      deadline: form.deadline || null,
      status: form.status,
      notes: form.notes.trim() || null,
    };
    // A restrictive RLS policy FILTERS an update/delete rather than raising, so
    // a refused write returns zero rows and no error. `.select('id')` is what
    // makes the difference visible — without it `data` is null either way.
    const { data: rows, error: err } = form.id
      ? await sb.from('opportunities').update(fields).eq('id', form.id).eq('family_id', familyId).select('id')
      : await sb.from('opportunities').insert({ ...fields, family_id: familyId, created_by: userId }).select('id');
    savingRef.current = false;
    setSaving(false);
    if (err) { toastError(describeDbError(err)); return; }
    if (wroteNoRows(rows)) { toastError(t('errors.thatChangeWasNotSaved')); return; }
    // `opportunities` is not in the realtime publication, so nothing re-reads
    // the list for us: without this the saved signup is not on screen.
    await refresh();
    success(form.id ? 'Signup updated' : 'Signup added');
    setModalOpen(false);
  }

  async function setStatus(o: Opportunity, status: OpportunityStatus) {
    const sb = createClient();
    const { data: rows, error: err } = await sb.from('opportunities').update({ status }).eq('id', o.id).eq('family_id', familyId).select('id');
    if (err) { toastError(describeDbError(err)); return; }
    if (wroteNoRows(rows)) { toastError(t('errors.thatChangeWasNotSaved')); return; }
    await refresh();
  }

  async function remove(o: Opportunity) {
    if (!(await askConfirm({ title: t('confirm.deleteNamed', { name: o.title }), body: t('confirm.cannotBeUndone') }))) return;
    const sb = createClient();
    const { data: rows, error: err } = await sb.from('opportunities').delete().eq('id', o.id).eq('family_id', familyId).select('id');
    if (err) { toastError(describeDbError(err)); return; }
    if (wroteNoRows(rows)) { toastError(t('errors.thatChangeWasNotSaved')); return; }
    await refresh();
    success(t('signupsModule.signupDeleted'));
  }

  // A sign-up date is a DATE, rendered as written (TIME-003).
  const fmtDate = (key: string | null) => key ? format.fmtDate(key, 'MMM d, yyyy') : null;
  const countdownLabel = (o: Opportunity) => {
    const d = daysToDeadline(o as OpportunityLike, tk);
    if (d == null) return null;
    if (d < 0) return `${Math.abs(d)}d ago`;
    if (d === 0) return 'Today';
    return `in ${d}d`;
  };

  if (loading) return <SkeletonList count={5} />;
  if (error) return <ErrorState message={typeof error === 'string' ? error : 'Failed to load signups'} />;

  const buckets = showDone ? BUCKET_ORDER : BUCKET_ORDER.filter((b) => b !== 'done');

  return (
    <div>
      <PageHeader
        title={t('signups.registrationsSignups')}
        description={t('signupsModule.neverMissACampSchool')}
        action={
          <div className="flex items-center gap-2">
            <AiInsight kind="signups" iconOnly />
            {canEdit && <Button onClick={openNew} className="gap-1.5"><Plus className="h-4 w-4" /> {t('signups.addSignup')}</Button>}
          </div>
        }
      />

      {/* Stats */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-6">
        <div className="rounded-2xl bg-surface/50 border border-border p-4 text-center">
          <div className="text-2xl font-bold text-fg">{stats.open}</div>
          <div className="text-xs text-muted mt-0.5">{t('signups.open')}</div>
        </div>
        <div className={cn('rounded-2xl border p-4 text-center', stats.closingSoon > 0 ? 'bg-amber-500/5 border-amber-500/30' : 'bg-surface/50 border-border')}>
          <div className={cn('text-2xl font-bold', stats.closingSoon > 0 ? 'text-amber-400' : 'text-fg')}>{stats.closingSoon}</div>
          <div className="text-xs text-muted mt-0.5">{t('signups.closingSoon')}</div>
        </div>
        <div className={cn('rounded-2xl border p-4 text-center', stats.missed > 0 ? 'bg-rose-500/5 border-rose-500/30' : 'bg-surface/50 border-border')}>
          <div className={cn('text-2xl font-bold', stats.missed > 0 ? 'text-rose-400' : 'text-fg')}>{stats.missed}</div>
          <div className="text-xs text-muted mt-0.5">{t('signups.missed')}</div>
        </div>
        <div className="rounded-2xl bg-surface/50 border border-border p-4 text-center">
          <div className="text-2xl font-bold text-emerald-400">{stats.registered}</div>
          <div className="text-xs text-muted mt-0.5">{t('signups.registered')}</div>
        </div>
      </div>

      {/* Filters */}
      <div className="flex items-start gap-2 mb-5">
        <div className="flex max-h-24 flex-1 flex-wrap items-center gap-1.5 overflow-y-auto">
          {[{ id: 'all', label: 'Everyone' }, ...members.map((m) => ({ id: m.id, label: m.display_name }))].map((opt) => (
            <button key={opt.id} onClick={() => setMemberFilter(opt.id)}
              className={cn('px-3 py-1.5 rounded-lg text-sm font-medium transition', memberFilter === opt.id ? 'bg-brand text-white' : 'bg-surface/50 text-muted hover:text-fg border border-border')}>
              {opt.label}
            </button>
          ))}
        </div>
        <label className="flex shrink-0 items-center gap-2 text-sm text-muted">
          <input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} className="h-4 w-4 rounded border-border" />
          {t('signups.showDecided')}
        </label>
      </div>

      {visible.length === 0 ? (
        <EmptyState icon={CalendarClock} title={t('signups.noSignupsTracked')}
          description={canEdit ? t('uiText.addCampSchoolAndActivityRegistrationsTo') : t('uiText.noSignupsHaveBeenAddedYet')}
          action={canEdit && <Button onClick={openNew} className="gap-1.5"><Plus className="h-4 w-4" /> {t('signups.addSignup')}</Button>} />
      ) : (
        <div className="space-y-6">
          {buckets.map((bucket) => {
            const list = grouped[bucket];
            if (list.length === 0) return null;
            return (
              <div key={bucket}>
                <h2 className={cn('text-sm font-semibold uppercase tracking-wider mb-2.5 flex items-center gap-2', BUCKET_ACCENT[bucket])}>
                  {bucket === 'missed' && <AlertTriangle className="h-4 w-4" />}
                  {bucket === 'closing_soon' && <Clock className="h-4 w-4" />}
                  {URGENCY_BUCKET_LABELS[bucket]} <span className="text-muted font-normal">({list.length})</span>
                </h2>
                <div className="space-y-2">
                  {list.map((row) => {
                    const o = oppById.get(row.id)!;
                    const missed = isMissed(row, tk);
                    return (
                      <div key={o.id} className={cn('rounded-xl border p-4', missed ? 'border-rose-500/30 bg-rose-500/[0.03]' : 'border-border bg-surface/50')}>
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-semibold text-fg">{o.title}</span>
                              {o.category && <span className="text-[10px] uppercase tracking-wide rounded bg-brand/10 text-brand-text px-1.5 py-0.5">{o.category}</span>}
                              <span className={cn('text-[10px] uppercase tracking-wide rounded border px-1.5 py-0.5', STATUS_STYLES[o.status])}>{OPPORTUNITY_STATUS_LABELS[o.status]}</span>
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
                              {o.member_id && <span className="inline-flex items-center gap-1"><Avatar name={memberName(o.member_id) ?? '?'} size={14} />{memberName(o.member_id)}</span>}
                              {o.opens_at && <span className="inline-flex items-center gap-1">{t('signups.registrationOpens')} {fmtDate(o.opens_at)}</span>}
                              {o.deadline && <span className={cn('inline-flex items-center gap-1', missed && 'text-rose-400')}><CalendarClock className="h-3.5 w-3.5" />{t('signups.deadline')} {fmtDate(o.deadline)} · {countdownLabel(o)}</span>}
                              {o.cost != null && <span className="inline-flex items-center gap-0.5"><DollarSign className="h-3.5 w-3.5" />{o.cost}</span>}
                              {o.url && <a href={safeWebLink(o.url) ?? undefined} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-brand-text hover:underline"><ExternalLink className="h-3.5 w-3.5" />{t('signups.register')}</a>}
                            </div>
                            {o.notes && <p className="mt-1.5 text-sm text-fg/80">{o.notes}</p>}
                          </div>
                          {canEdit && (
                            <div className="flex items-center gap-1 flex-shrink-0">
                              {o.status !== 'registered' && (
                                <button onClick={() => setStatus(o, 'registered')} aria-label={t('signups.markRegistered')} className="p-1.5 rounded-lg text-muted hover:text-emerald-400 hover:bg-elevated"><Check className="h-4 w-4" /></button>
                              )}
                              <button onClick={() => openEdit(o)} aria-label={t('signups.edit')} className="p-1.5 rounded-lg text-muted hover:text-fg hover:bg-elevated"><Pencil className="h-4 w-4" /></button>
                              <button onClick={() => remove(o)} aria-label={t('signups.delete')} className="p-1.5 rounded-lg text-muted hover:text-rose-400 hover:bg-elevated"><Trash2 className="h-4 w-4" /></button>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Modal */}
      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title={form.id ? t('dialogTitle.editSignup') : t('dialogTitle.addSignup')}>
        <form onSubmit={save} className="space-y-4">
          <Field label={t('signups.whatIsIt')} required>
            {(id) => <Input id={id} value={form.title} onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))} placeholder={t('signups.eGSummerSoccerCamp')} autoFocus />}
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('signups.category')}>
              {(id) => (
                <Select id={id} value={form.category} onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))}>
                  {CATEGORIES.map((c) => <option key={c} value={c}>{c[0].toUpperCase() + c.slice(1)}</option>)}
                </Select>
              )}
            </Field>
            <Field label="For">
              {(id) => (
                <Select id={id} value={form.member_id} onChange={(e) => setForm((f) => ({ ...f, member_id: e.target.value }))}>
                  <option value="">{t('signups.wholeFamily')}</option>
                  {members.map((m) => <option key={m.id} value={m.id}>{m.display_name}</option>)}
                </Select>
              )}
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('signups.registrationOpens')}>
              {(id) => <Input id={id} type="date" value={form.opens_at} onChange={(e) => setForm((f) => ({ ...f, opens_at: e.target.value }))} />}
            </Field>
            <Field label={t('signups.deadline')}>
              {(id) => <Input id={id} type="date" value={form.deadline} onChange={(e) => setForm((f) => ({ ...f, deadline: e.target.value }))} />}
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('signups.cost')}>
              {(id) => <Input id={id} type="number" inputMode="decimal" min={0} step="0.01" value={form.cost} onChange={(e) => setForm((f) => ({ ...f, cost: e.target.value }))} placeholder="0.00" />}
            </Field>
            <Field label={t('signups.status')}>
              {(id) => (
                <Select id={id} value={form.status} onChange={(e) => setForm((f) => ({ ...f, status: e.target.value as OpportunityStatus }))}>
                  {(Object.keys(OPPORTUNITY_STATUS_LABELS) as OpportunityStatus[]).map((s) => <option key={s} value={s}>{OPPORTUNITY_STATUS_LABELS[s]}</option>)}
                </Select>
              )}
            </Field>
          </div>
          <Field label={t('signups.registrationLink')}>
            {(id) => <Input id={id} type="url" value={form.url} onChange={(e) => setForm((f) => ({ ...f, url: e.target.value }))} placeholder="https://…" />}
          </Field>
          <Field label={t('signups.notes')}>
            {(id) => <Textarea id={id} value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} placeholder={t('signups.spotsLimitedBringForms')} />}
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setModalOpen(false)}>{t('signups.cancel')}</Button>
            <Button type="submit" disabled={saving}>{saving ? 'Saving…' : form.id ? 'Save changes' : 'Add signup'}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
