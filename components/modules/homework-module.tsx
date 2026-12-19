'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  BookOpen, Plus, Pencil, Trash2, Check, AlertTriangle, Clock,
  CircleDashed, GraduationCap,
} from 'lucide-react';
import { useApp } from '@/components/app/app-context';
import { useRealtimeQuery } from '@/lib/hooks/use-realtime-query';
import { createClient } from '@/lib/supabase/client';
import { readAllAsQuery } from '@/lib/supabase/read-all';
import { describeDbError, wroteNoRows } from '@/lib/supabase/errors';
import { mayAskInsight } from '@/lib/ai/insights';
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
  groupByDue, homeworkStats, isOverdue, HOMEWORK_STATUS_LABELS, DUE_BUCKET_LABELS,
  type HomeworkLike, type DueBucket,
} from '@/lib/homework/board';
import type { Tables, HomeworkStatus } from '@/lib/database.types';
import { useTranslations } from '@/components/i18n/locale-provider';
import { useFamilyClock, useFormat } from '@/components/i18n/use-format';
import { datetimeLocalToInstant, instantToDatetimeLocal } from '@/lib/time/datetime-local';
import { useConfirm } from '@/components/ui/confirm';

type Homework = Tables<'homework_assignments'>;

const BUCKET_ORDER: DueBucket[] = ['overdue', 'today', 'upcoming', 'no_date', 'done'];
const BUCKET_ACCENT: Record<DueBucket, string> = {
  overdue: 'text-rose-400', today: 'text-amber-400', upcoming: 'text-sky-400',
  no_date: 'text-muted', done: 'text-emerald-400',
};
const NEXT_STATUS: Record<HomeworkStatus, HomeworkStatus> = {
  assigned: 'in_progress', in_progress: 'done', done: 'assigned', submitted: 'assigned',
};

const blank = { id: '', member_id: '', subject: '', title: '', details: '', due_at: '', status: 'assigned' as HomeworkStatus };

/** Statuses still to do — `isOpen` in lib/homework/board.ts. */
const OPEN_STATUSES: HomeworkStatus[] = ['assigned', 'in_progress'];
const DONE_STATUSES: HomeworkStatus[] = ['done', 'submitted'];
/** Finished homework is listed newest first up to this, and counted exactly. */
const COMPLETED_SHOWN = 200;
/** Open homework is read whole; past this many the read fails rather than cuts. */
const OPEN_MAX = 20_000;

export function HomeworkModule() {
  const format = useFormat();
  // The due-date input is a reading on the FAMILY's clock, both ways: a
  // device-zone `new Date(value)` shifted it for a parent entering it away.
  const clock = useFamilyClock();
  const t = useTranslations();
  const askConfirm = useConfirm();
  const { familyId, userId, members, role } = useApp();
  const { success, error: toastError } = useToast();

  const [memberFilter, setMemberFilter] = useState('all');
  const [showDone, setShowDone] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState(blank);
  const [saving, setSaving] = useState(false);

  // One unpaged select of every assignment stopped at db-max-rows (1,000) with
  // no sign of it, and finished homework is never purged. Ordered oldest-due
  // first, it was today's and upcoming work — and everything undated — that fell
  // off the end, while Open, Overdue and Completed% were computed from the rest.
  // Open homework is read whole (past the ceiling the read fails and the screen
  // says so); finished homework is listed newest first up to a bound, for the
  // student in view, and counted exactly.
  const memberScope = memberFilter === 'all' ? null : memberFilter;
  const openQ = useRealtimeQuery<Homework>({
    table: 'homework_assignments', familyId, deps: [familyId, 'open'],
    fetcher: (sb) => readAllAsQuery<Homework>((from, to) => sb.from('homework_assignments').select('*')
      .eq('family_id', familyId).in('status', OPEN_STATUSES)
      .order('due_at', { ascending: true, nullsFirst: false }).order('id').range(from, to), { max: OPEN_MAX }),
  });
  const doneQ = useRealtimeQuery<Homework>({
    table: 'homework_assignments', familyId, deps: [familyId, 'done', memberScope],
    fetcher: (sb) => readAllAsQuery<Homework>((from, to) => {
      const read = sb.from('homework_assignments').select('*').eq('family_id', familyId).in('status', DONE_STATUSES);
      return (memberScope ? read.eq('member_id', memberScope) : read)
        .order('completed_at', { ascending: false, nullsFirst: false }).order('id').range(from, to);
    }, { max: COMPLETED_SHOWN, failOnMax: false }),
  });
  const doneCountQ = useRealtimeQuery<{ total: number }>({
    table: 'homework_assignments', familyId, deps: [familyId, 'done-count', memberScope],
    fetcher: async (sb) => {
      const read = sb.from('homework_assignments').select('id', { count: 'exact', head: true })
        .eq('family_id', familyId).in('status', DONE_STATUSES);
      const { count, error: countError } = await (memberScope ? read.eq('member_id', memberScope) : read);
      return { data: countError ? null : [{ total: count ?? 0 }], error: countError };
    },
  });
  // homework_assignments is not in the realtime publication, so nothing arrives
  // to say a row changed: after its own write the board re-reads what it shows —
  // the open list, the finished list and the finished count — or the new, ticked
  // or deleted assignment stayed as it was until the page was reloaded.
  const reload = () => Promise.all([openQ.refresh(), doneQ.refresh(), doneCountQ.refresh()]);
  // A guest views the household's homework; the database refuses a guest's
  // insert, update and delete (0481), so the board does not offer them.
  const readOnly = role === 'guest';
  const loading = openQ.loading || doneQ.loading || doneCountQ.loading;
  const error = openQ.error || doneQ.error || doneCountQ.error;

  const memberName = (id: string | null) => members.find((m) => m.id === id)?.display_name ?? null;
  const students = useMemo(() => members.filter((m) => m.role === 'child' || m.role === 'teen'), [members]);
  // The FAMILY's clock, not the device's: "Due today" is the family's day
  // (lib/homework/board.ts dueBucket), and `now` moves on when that day does
  // rather than staying frozen at the moment the page was opened.
  const familyToday = clock.todayKey();
  const [now, setNow] = useState(() => new Date()); // instant: compared with due_at; its day is read in clock.timeZone
  useEffect(() => { setNow(new Date()); }, [familyToday]);

  const visible = useMemo(() => {
    let list = [...openQ.data, ...doneQ.data];
    if (memberScope) list = list.filter((h) => h.member_id === memberScope);
    return list;
  }, [openQ.data, doneQ.data, memberScope]);
  const doneTotal = doneCountQ.data[0]?.total ?? 0;

  const stats = useMemo(() => {
    const open = homeworkStats(visible.filter((h) => OPEN_STATUSES.includes(h.status)) as HomeworkLike[], now);
    const total = open.open + doneTotal;
    // Over every assignment, finished ones counted rather than listed.
    return { ...open, completionRate: total === 0 ? 0 : Math.round((doneTotal / total) * 100) };
  }, [visible, now, doneTotal]);
  const grouped = useMemo(() => groupByDue(visible as HomeworkLike[], now, clock.timeZone), [visible, now, clock.timeZone]);
  const hwById = useMemo(() => new Map(visible.map((h) => [h.id, h])), [visible]);
  const canAskInsight = mayAskInsight('homework', role);

  function openNew() { setForm({ ...blank, member_id: students[0]?.id ?? '' }); setModalOpen(true); }
  function openEdit(h: Homework) {
    setForm({ id: h.id, member_id: h.member_id ?? '', subject: h.subject ?? '', title: h.title, details: h.details ?? '', due_at: instantToDatetimeLocal(h.due_at, clock.timeZone), status: h.status });
    setModalOpen(true);
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!form.title.trim()) { toastError(t('homeworkModule.titleIsRequired')); return; }
    setSaving(true);
    const sb = createClient();
    const isDone = form.status === 'done' || form.status === 'submitted';
    // Homework that was already finished keeps the time it was finished: an edit
    // to its name used to stamp it finished now and move it up the newest-first list.
    const before = form.id ? hwById.get(form.id) : undefined;
    const finishedAt = before && DONE_STATUSES.includes(before.status) ? before.completed_at : null;
    const fields = {
      member_id: form.member_id || null,
      subject: form.subject.trim() || null,
      title: form.title.trim(),
      details: form.details.trim() || null,
      due_at: form.due_at ? datetimeLocalToInstant(form.due_at, clock.timeZone) : null,
      status: form.status,
      completed_at: isDone ? finishedAt ?? new Date().toISOString() : null,
    };
    // Under RLS a refused row comes back with no error and zero rows, which this used to report as done. Audit C1-S9-82.
    const { data: saved, error: err } = form.id
      ? await sb.from('homework_assignments').update(fields).eq('id', form.id).select('id')
      : await sb.from('homework_assignments').insert({ ...fields, family_id: familyId, created_by: userId }).select('id');
    if (err) { setSaving(false); toastError(describeDbError(err)); return; }
    if (wroteNoRows(saved)) { setSaving(false); toastError(t('errors.thatChangeWasNotSaved')); return; }
    await reload();
    setSaving(false);
    success(form.id ? 'Homework updated' : 'Homework added');
    setModalOpen(false);
  }

  async function cycleStatus(h: Homework) {
    if (readOnly) return;
    const next = NEXT_STATUS[h.status];
    const isDone = next === 'done' || next === 'submitted';
    const sb = createClient();
    const { data: updated2, error: err } = await sb.from('homework_assignments').update({
      status: next, completed_at: isDone ? new Date().toISOString() : null,
    }).eq('id', h.id).select('id');
    if (err) { toastError(describeDbError(err)); return; }
    if (wroteNoRows(updated2)) { toastError(t('errors.thatChangeWasNotSaved')); return; }
    await reload();
  }

  async function remove(h: Homework) {
    if (!(await askConfirm({ title: t('confirm.deleteNamed', { name: h.title }), body: t('confirm.cannotBeUndone') }))) return;
    const sb = createClient();
    const { data: removed, error: err } = await sb.from('homework_assignments').delete().eq('id', h.id).select('id');
    if (err) { toastError(describeDbError(err)); return; }
    if (wroteNoRows(removed)) { toastError(t('errors.thatChangeWasNotSaved')); return; }
    await reload();
    success(t('homeworkModule.homeworkDeleted'));
  }

  const fmtDue = (iso: string | null) => {
    if (!iso) return null;
    return format.fmtDate(iso, "EEE, MMM d 'at' h:mm a");
  };

  if (loading) return <SkeletonList count={5} />;
  if (error) return <ErrorState message={typeof error === 'string' ? error : 'Failed to load homework'} />;

  const buckets = showDone ? BUCKET_ORDER : BUCKET_ORDER.filter((b) => b !== 'done');

  return (
    <div>
      <PageHeader
        title={t('homework.homework')}
        description={t('homeworkModule.keepEveryAssignmentOnTrack')}
        action={<div className="flex items-center gap-2">{canAskInsight && <AiInsight kind="homework" />}{!readOnly && <Button onClick={openNew} className="gap-1.5"><Plus className="h-4 w-4" /> {t('homework.addHomework')}</Button>}</div>}
      />

      {/* Stats */}
      <div className="grid grid-cols-3 gap-3 mb-6">
        <div className="rounded-2xl bg-surface/50 border border-border p-4 text-center">
          <div className="text-2xl font-bold text-fg">{stats.open}</div>
          <div className="text-xs text-muted mt-0.5">{t('homework.open')}</div>
        </div>
        <div className={cn('rounded-2xl border p-4 text-center', stats.overdue > 0 ? 'bg-rose-500/5 border-rose-500/30' : 'bg-surface/50 border-border')}>
          <div className={cn('text-2xl font-bold', stats.overdue > 0 ? 'text-rose-400' : 'text-fg')}>{stats.overdue}</div>
          <div className="text-xs text-muted mt-0.5">{t('homework.overdue')}</div>
        </div>
        <div className="rounded-2xl bg-surface/50 border border-border p-4 text-center">
          <div className="text-2xl font-bold text-emerald-400">{stats.completionRate}%</div>
          <div className="text-xs text-muted mt-0.5">{t('homework.completed')}</div>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-1.5 mb-5">
        {[{ id: 'all', label: 'Everyone' }, ...students.map((s) => ({ id: s.id, label: s.display_name }))].map((opt) => (
          <button key={opt.id} onClick={() => setMemberFilter(opt.id)}
            className={cn('px-3 py-1.5 rounded-lg text-sm font-medium transition', memberFilter === opt.id ? 'bg-brand text-white' : 'bg-surface/50 text-muted hover:text-fg border border-border')}>
            {opt.label}
          </button>
        ))}
        <label className="ml-auto flex items-center gap-2 text-sm text-muted">
          <input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} className="h-4 w-4 rounded border-border" />
          {t('homework.showCompleted')}
        </label>
      </div>

      {visible.length === 0 && doneTotal === 0 ? (
        <EmptyState icon={BookOpen} title={t('homework.noHomeworkYet')}
          description={t('homeworkModule.addAssignmentsToTrackDue')}
          action={readOnly ? undefined : <Button onClick={openNew} className="gap-1.5"><Plus className="h-4 w-4" /> {t('homework.addHomework')}</Button>} />
      ) : !showDone && visible.every((h) => !OPEN_STATUSES.includes(h.status)) ? (
        // Everything is finished and finished work is hidden: say so, not a blank board.
        <EmptyState icon={Check} title={t('homeworkModule.allDoneTitle')} description={t('homeworkModule.allDoneBody')} />
      ) : (
        <div className="space-y-6">
          {buckets.map((bucket) => {
            const list = grouped[bucket];
            if (list.length === 0) return null;
            return (
              <div key={bucket}>
                <h2 className={cn('text-sm font-semibold uppercase tracking-wider mb-2.5 flex items-center gap-2', BUCKET_ACCENT[bucket])}>
                  {bucket === 'overdue' && <AlertTriangle className="h-4 w-4" />}
                  {bucket === 'today' && <Clock className="h-4 w-4" />}
                  {DUE_BUCKET_LABELS[bucket]} <span className="text-muted font-normal">({bucket === 'done' ? doneTotal : list.length})</span>
                </h2>
                <div className="space-y-2">
                  {list.map((row) => {
                    const h = hwById.get(row.id)!;
                    const overdue = isOverdue(row, now);
                    const done = h.status === 'done' || h.status === 'submitted';
                    return (
                      <div key={h.id} className={cn('flex items-start gap-3 rounded-xl border p-3.5', overdue ? 'border-rose-500/30 bg-rose-500/[0.03]' : 'border-border bg-surface/50')}>
                        <button onClick={() => cycleStatus(h)} disabled={readOnly} aria-label={t('homework.cycleStatus')}
                          className={cn('mt-0.5 inline-flex h-6 w-6 items-center justify-center rounded-lg border flex-shrink-0 transition coarse:min-h-11 coarse:min-w-11',
                            done ? 'bg-emerald-500 border-emerald-500 text-white'
                              : h.status === 'in_progress' ? 'border-amber-500 text-amber-400'
                              : 'border-border text-muted hover:border-brand/50')}>
                          {done ? <Check className="h-4 w-4" /> : h.status === 'in_progress' ? <CircleDashed className="h-4 w-4" /> : null}
                        </button>
                        <div className="flex-1 min-w-0">
                          <div className={cn('text-sm font-medium flex items-center gap-2 flex-wrap', done ? 'text-muted line-through' : 'text-fg')}>
                            {h.subject && <span className="text-xs uppercase tracking-wide text-brand-text bg-brand/10 rounded px-1.5 py-0.5 no-underline">{h.subject}</span>}
                            {h.title}
                          </div>
                          {h.details && <div className="text-xs text-muted mt-0.5">{h.details}</div>}
                          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted">
                            {h.member_id && <span className="inline-flex items-center gap-1"><Avatar name={memberName(h.member_id) ?? '?'} size={14} />{memberName(h.member_id)}</span>}
                            {h.due_at && <span className={cn(overdue && 'text-rose-400')}>Due {fmtDue(h.due_at)}</span>}
                            <span className="text-muted">· {HOMEWORK_STATUS_LABELS[h.status]}</span>
                          </div>
                        </div>
                        {!readOnly && <div className="flex items-center gap-1 flex-shrink-0">
                          <button onClick={() => openEdit(h)} aria-label={t('homework.edit')} className="p-1.5 rounded-lg text-muted hover:text-fg hover:bg-elevated"><Pencil className="h-4 w-4" /></button>
                          <button onClick={() => remove(h)} aria-label={t('homework.delete')} className="p-1.5 rounded-lg text-muted hover:text-rose-400 hover:bg-elevated"><Trash2 className="h-4 w-4" /></button>
                        </div>}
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
      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title={form.id ? t('dialogTitle.editHomework') : t('dialogTitle.addHomework')}>
        <form onSubmit={save} className="space-y-4">
          <Field label={t('homework.assignment')} required>
            {(id) => <Input id={id} value={form.title} onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))} placeholder={t('homework.eGChapter7Problems1')} autoFocus />}
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('homework.subject')}>
              {(id) => <Input id={id} value={form.subject} onChange={(e) => setForm((f) => ({ ...f, subject: e.target.value }))} placeholder={t('homework.math')} />}
            </Field>
            <Field label={t('homework.student')}>
              {(id) => (
                <Select id={id} value={form.member_id} onChange={(e) => setForm((f) => ({ ...f, member_id: e.target.value }))}>
                  <option value="">{t('homework.unassigned')}</option>
                  {members.map((m) => <option key={m.id} value={m.id}>{m.display_name}</option>)}
                </Select>
              )}
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Due">
              {(id) => <Input id={id} type="datetime-local" value={form.due_at} onChange={(e) => setForm((f) => ({ ...f, due_at: e.target.value }))} />}
            </Field>
            <Field label={t('homework.status')}>
              {(id) => (
                <Select id={id} value={form.status} onChange={(e) => setForm((f) => ({ ...f, status: e.target.value as HomeworkStatus }))}>
                  {(Object.keys(HOMEWORK_STATUS_LABELS) as HomeworkStatus[]).map((s) => <option key={s} value={s}>{HOMEWORK_STATUS_LABELS[s]}</option>)}
                </Select>
              )}
            </Field>
          </div>
          <Field label={t('homework.details')}>
            {(id) => <Textarea id={id} value={form.details} onChange={(e) => setForm((f) => ({ ...f, details: e.target.value }))} placeholder={t('homework.instructionsResourcesPageNumbers')} />}
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setModalOpen(false)}>{t('homework.cancel')}</Button>
            <Button type="submit" disabled={saving}>{saving ? 'Saving…' : form.id ? 'Save changes' : 'Add homework'}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
