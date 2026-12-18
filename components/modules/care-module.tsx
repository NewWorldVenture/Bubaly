'use client';

import { useMemo, useState } from 'react';
import {
  HeartHandshake, Plus, Pencil, Trash2, Phone, Home as HomeIcon, PhoneCall,
  UtensilsCrossed, Pill, Stethoscope, AlertTriangle, StickyNote, Clock, Heart,
} from 'lucide-react';
import { useApp } from '@/components/app/app-context';
import { isManager } from '@/lib/constants/roles';
import { notesInScope, readsEveryNote } from '@/lib/care/note-scope';
import { useRealtimeQuery } from '@/lib/hooks/use-realtime-query';
import { createClient } from '@/lib/supabase/client';
import { describeDbError, wroteNoRows } from '@/lib/supabase/errors';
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
  sortByRecent, lastContact, isContactOverdue, averageWellbeing,
  groupByDay, entriesInLastDays,
  type CareEntryLike, type CareLogType,
} from '@/lib/care/log';
import type { Tables } from '@/lib/database.types';
import { useLocale, useTranslations } from '@/components/i18n/locale-provider';
import { useFamilyClock, useFormat } from '@/components/i18n/use-format';
import { datetimeLocalToInstant } from '@/lib/time/datetime-local';
import { toLocalInput } from '@/lib/time/local-input';

type CareEntry = Tables<'care_log'>;

const TYPE_ICON: Record<CareLogType, typeof Phone> = {
  check_in: PhoneCall, visit: HomeIcon, call: Phone, meal: UtensilsCrossed,
  medication: Pill, appointment: Stethoscope, incident: AlertTriangle, note: StickyNote,
};
const TYPE_ACCENT: Record<CareLogType, string> = {
  check_in: 'text-sky-400', visit: 'text-violet-400', call: 'text-emerald-400', meal: 'text-amber-400',
  medication: 'text-rose-400', appointment: 'text-blue-400', incident: 'text-rose-500', note: 'text-muted',
};

// `stored_at` is the edited entry's instant, so an edit that leaves the time
// alone keeps it to the second (the box shows minutes).
const blank = { id: '', log_type: 'check_in' as CareLogType, occurred_at: '', stored_at: '', wellbeing: '', note: '' };

// Log-type labels as catalogue keys (I18N-002); CARE_LOG_TYPE_LABELS in
// lib/care/log.ts stays the English source for anything that is not a screen.
const CARE_TYPE_KEYS: Record<CareLogType, string> = {
  check_in: 'careModule.logTypeCheckIn', visit: 'careModule.logTypeVisit', call: 'careModule.logTypeCall',
  meal: 'careModule.logTypeMeal', medication: 'careModule.logTypeMedication',
  appointment: 'careModule.logTypeAppointment', incident: 'careModule.logTypeIncident', note: 'careModule.logTypeNote',
};

export function CareModule() {
  const locale = useLocale();
  const clock = useFamilyClock();
  const format = useFormat();
  const tr = useTranslations();
  const { fmtTimeAgo } = useFormat();
  const typeLabel = (type: string) => (type in CARE_TYPE_KEYS ? tr(CARE_TYPE_KEYS[type as CareLogType]) : type);
  const { familyId, userId, members, selfMember, role } = useApp();
  // C1-S8-09: an entry belongs to whoever recorded it. Anyone may ADD one — 0032
  // exists so the whole family can log a check-in — but editing and deleting
  // are the author's, or a manager's for moderation. The card already shows
  // "by <name>"; these controls agree with it. This is the UI half: the
  // branch's `a_record_about_you_is_not_yours_to_rewrite` migration that made
  // the database say the same was dropped on the merge with main (C1-S9-89)
  // and is recorded in finalaudit.md for the owner to decide.
  const mayEdit = (e: CareEntry) => e.logged_by === selfMember?.id || isManager(role);
  const { success, error: toastError } = useToast();

  const [recipientId, setRecipientId] = useState<string>(members[0]?.id ?? '');
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState(blank);
  const [saving, setSaving] = useState(false);

  const seesEveryNote = readsEveryNote(role);
  // care_log is not in the realtime publication, so nothing re-reads the list
  // for us: every write below re-reads it itself, or the screen keeps showing
  // the log as it was before the write.
  const { data: entries, loading, error, refresh } = useRealtimeQuery<CareEntry>({
    table: 'care_log', familyId, deps: [familyId, role, userId],
    // Keep the rolling window and row cap, but narrow an author's read before
    // the cap: newer notes by others must not crowd their own history out.
    fetcher: (sb) => {
      const query = sb.from('care_log').select('*').eq('family_id', familyId);
      const scoped = seesEveryNote ? query : query.eq('created_by', userId);
      return scoped.gte('occurred_at', new Date(Date.now() - 365 * 24 * 60 * 60 * 1000).toISOString())
        .order('occurred_at', { ascending: false }).limit(1000);
    },
  });

  const memberName = (id: string | null) => members.find((m) => m.id === id)?.display_name ?? null;
  const now = useMemo(() => new Date(), []); // instant: overdue and last-7-days compare instants (lib/care/log.ts)

  // The held 0510: a parent, an adult or a caregiver reads every note; anyone
  // else the ones they wrote, so the summaries below are a reader of every
  // note's alone (built from part of a log they would read as the whole).
  const recipientEntries = useMemo(
    () => notesInScope(entries ?? [], role, userId, (e) => e.created_by).filter((e) => e.member_id === recipientId),
    [entries, recipientId, role, userId],
  );
  const entryLikes = useMemo<CareEntryLike[]>(
    () => recipientEntries.map((e) => ({ id: e.id, occurred_at: e.occurred_at, wellbeing: e.wellbeing, log_type: e.log_type })),
    [recipientEntries],
  );

  const overdue = isContactOverdue(entryLikes, now, 24);
  const avgWellbeing = averageWellbeing(entryLikes);
  const weekCount = entriesInLastDays(entryLikes, now, 7);
  const grouped = useMemo(() => groupByDay(recipientEntries, clock.timeZone), [recipientEntries, clock]);
  const entryById = useMemo(() => new Map(recipientEntries.map((e) => [e.id, e])), [recipientEntries]);

  // The "When" box is a <input type="datetime-local">, a wall reading with no
  // zone. It was filled from the DEVICE's clock and saved with `new Date(value)`,
  // the device's clock again, while the log groups and prints every entry on
  // the FAMILY's (TIME-003): a caregiver away from home who logged a 15:00
  // visit filed it under another hour. Both halves now use the family's clock.
  function openNew(type: CareLogType = 'check_in') {
    setForm({ ...blank, log_type: type, occurred_at: toLocalInput(new Date().toISOString(), clock.timeZone) });
    setModalOpen(true);
  }
  function openEdit(e: CareEntry) {
    setForm({ id: e.id, log_type: e.log_type, occurred_at: toLocalInput(e.occurred_at, clock.timeZone), stored_at: e.occurred_at, wellbeing: e.wellbeing != null ? String(e.wellbeing) : '', note: e.note ?? '' });
    setModalOpen(true);
  }

  async function save(ev: React.FormEvent) {
    ev.preventDefault();
    if (!recipientId) { toastError(tr('careModule.pickWhoTheCareIs')); return; }
    // Blank is now; an edit whose box still shows its own time keeps it; a
    // reading that is not on the family's calendar is refused, never rolled
    // into another day.
    const occurredAt = !form.occurred_at ? new Date().toISOString()
      : form.stored_at && form.occurred_at === toLocalInput(form.stored_at, clock.timeZone) ? form.stored_at
        : datetimeLocalToInstant(form.occurred_at, clock.timeZone);
    if (!occurredAt) { toastError(tr('errors.thatTimeIsNotOnTheFamilysClock')); return; }
    setSaving(true);
    const sb = createClient();
    const fields = {
      member_id: recipientId,
      log_type: form.log_type,
      occurred_at: occurredAt,
      wellbeing: form.wellbeing ? Number(form.wellbeing) : null,
      note: form.note.trim() || null,
    };
    // RLS FILTERS an UPDATE rather than refusing it, so a row the caller may
    // not rewrite comes back `error: null` with nothing changed. See
    // tests/a-filtered-delete-is-not-a-deletion.test.ts: the `family_id`
    // predicate bounds the write to one household and `.select('id')` makes
    // the empty result an answer. An INSERT needs neither — RLS refuses one
    // with an error instead of filtering it away.
    const { data, error: err } = form.id
      ? await sb.from('care_log').update(fields).eq('id', form.id).eq('family_id', familyId).select('id')
      : await sb.from('care_log').insert({ ...fields, family_id: familyId, logged_by: selfMember?.id ?? null, created_by: userId }).select('id');
    setSaving(false);
    if (err) { toastError(describeDbError(err)); return; }
    if (wroteNoRows(data)) { toastError(tr('errors.thatChangeWasNotSaved')); return; }
    success(form.id ? tr('careModule.entryUpdated') : tr('careModule.careLogged'));
    setModalOpen(false);
    await refresh();
  }

  async function quickLog(type: CareLogType) {
    if (!recipientId) { toastError(tr('careModule.pickWhoTheCareIs')); return; }
    const sb = createClient();
    const { error: err } = await sb.from('care_log').insert({
      family_id: familyId, member_id: recipientId, log_type: type,
      occurred_at: new Date().toISOString(), logged_by: selfMember?.id ?? null, created_by: userId,
    });
    if (err) { toastError(describeDbError(err)); return; }
    success(tr('careModule.typeLogged', { type: typeLabel(type) }));
    await refresh();
  }

  async function remove(e: CareEntry) {
    if (!confirm(tr('careModule.deleteThisCareEntry'))) return;
    const sb = createClient();
    // RLS filters a DELETE rather than refusing it, so without `.select('id')`
    // a row this member may not remove returns `error: null` and the module
    // reports success over a record that is still there.
    // 0430 treats care_log as Rule B — a record of medical fact about someone,
    // which its subject may not erase.
    const { data, error: err } = await sb.from('care_log').delete()
      .eq('id', e.id).eq('family_id', familyId).select('id');
    if (err) { toastError(describeDbError(err)); return; }
    if (wroteNoRows(data)) { toastError(tr('errors.thatChangeWasNotSaved')); return; }
    success(tr('careModule.entryDeleted'));
    await refresh();
  }

  // The family's clock; a day KEY is a date, rendered as written (TIME-003).
  const fmtTime = (iso: string) => format.fmtTime(iso);
  const fmtDay = (key: string) => format.fmtDate(key, 'EEEE, MMM d');
  // An inline ladder built from English literals — the fifth in this codebase, and
  // invisible to the hardcoded-locale scan because it held no locale to find. The
  // shared helper reads the timestamp rather than the derived hour count, so
  // "45m ago" is now possible where this rounded everything under an hour to one
  // label.
  const last = lastContact(entryLikes);
  const sinceLabel = last ? fmtTimeAgo(last.occurred_at, { now }) : tr('care.noContactLogged');

  if (loading) return <SkeletonList count={5} />;
  if (error) return <ErrorState message={typeof error === 'string' ? error : tr('careModule.failedToLoadCareLog')} />;

  return (
    <div>
      <PageHeader
        title={tr('care.careLog')}
        description={tr('careModule.coordinateCareForALoved')}
        action={<div className="flex items-center gap-2"><AiInsight kind="care" iconOnly /><Button onClick={() => openNew()} className="gap-1.5"><Plus className="h-4 w-4" /> {tr('care.logCare')}</Button></div>}
      />

      {/* Recipient selector */}
      <div className="flex max-h-28 flex-wrap items-center gap-2 mb-5 overflow-y-auto">
        <span className="text-sm text-muted">{tr('care.caringFor')}</span>
        {members.map((m) => (
          <button key={m.id} onClick={() => setRecipientId(m.id)}
            className={cn('inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium border transition',
              recipientId === m.id ? 'bg-brand text-white border-brand' : 'bg-surface/50 text-muted border-border hover:text-fg')}>
            <Avatar name={m.display_name} size={18} />{m.display_name}
          </button>
        ))}
      </div>

      {!recipientId ? (
        <EmptyState icon={HeartHandshake} title={tr('care.addAFamilyMember')} description={tr('careModule.addFamilyMembersToStart')} />
      ) : (
        <>
          {!seesEveryNote && (
            <p className="text-sm text-muted mb-6">{tr('careModule.onlyTheCareYouLogged', { name: memberName(recipientId) ?? '' })}</p>
          )}
          {/* Status cards */}
          {seesEveryNote && <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-6">
            <div className={cn('rounded-2xl border p-5', overdue ? 'bg-amber-500/5 border-amber-500/30' : 'bg-surface/50 border-border')}>
              <div className="flex items-center gap-2 text-xs text-muted uppercase tracking-wider mb-1.5">
                <Clock className="h-4 w-4" /> {tr('care.lastContact')}
              </div>
              <div className={cn('text-2xl font-bold', overdue ? 'text-amber-400' : 'text-fg')}>{sinceLabel}</div>
              {overdue && <div className="text-xs text-amber-400 mt-1">{tr('care.checkInSoon')}</div>}
            </div>
            <div className="rounded-2xl bg-surface/50 border border-border p-5">
              <div className="flex items-center gap-2 text-xs text-muted uppercase tracking-wider mb-1.5">
                <Heart className="h-4 w-4" /> Well-being
              </div>
              <div className="text-2xl font-bold text-fg">{avgWellbeing == null ? '—' : `${avgWellbeing}/5`}</div>
              <div className="text-xs text-muted mt-1">{tr('care.averageRated')}</div>
            </div>
            <div className="rounded-2xl bg-surface/50 border border-border p-5">
              <div className="flex items-center gap-2 text-xs text-muted uppercase tracking-wider mb-1.5">
                <HeartHandshake className="h-4 w-4" /> {tr('care.thisWeek')}
              </div>
              <div className="text-2xl font-bold text-fg">{weekCount}</div>
              <div className="text-xs text-muted mt-1">{tr('care.careTouchpoints')}</div>
            </div>
          </div>}

          {/* Quick log */}
          <div className="flex flex-wrap gap-1.5 mb-6">
            {(['check_in', 'call', 'visit', 'meal', 'medication', 'incident'] as CareLogType[]).map((type) => {
              const Icon = TYPE_ICON[type];
              return (
                <button key={type} onClick={() => quickLog(type)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium bg-surface/50 border border-border text-fg/80 hover:text-fg hover:border-brand/40 transition">
                  <Icon className={cn('h-4 w-4', TYPE_ACCENT[type])} /> {typeLabel(type)}
                </button>
              );
            })}
          </div>

          {/* Timeline */}
          {recipientEntries.length === 0 ? (
            <EmptyState icon={HeartHandshake} title={tr('careModule.noCareLoggedFor', { name: memberName(recipientId) ?? '' })}
              description={tr('careModule.useTheQuickLogButtons')}
              action={<Button onClick={() => openNew()} className="gap-1.5"><Plus className="h-4 w-4" /> {tr('care.logCare')}</Button>} />
          ) : (
            <div className="space-y-6">
              {grouped.map(([day, dayEntries]) => (
                <div key={day}>
                  <h2 className="text-sm font-semibold text-fg mb-2.5">{fmtDay(day)}</h2>
                  <div className="relative pl-5">
                    <div className="absolute left-1.5 top-2 bottom-2 w-px bg-elevated" />
                    <div className="space-y-4">
                      {sortByRecent(dayEntries.map((e) => ({ id: e.id, occurred_at: e.occurred_at, wellbeing: e.wellbeing, log_type: e.log_type }))).map((row) => {
                        const e = entryById.get(row.id)!;
                        const Icon = TYPE_ICON[e.log_type];
                        return (
                          <div key={e.id} className="flex gap-3 items-start group">
                            <div className="relative -left-[1.4rem] mt-0.5 flex-shrink-0">
                              <div className={cn('w-7 h-7 rounded-full bg-surface border border-border flex items-center justify-center', TYPE_ACCENT[e.log_type])}>
                                <Icon className="h-3.5 w-3.5" />
                              </div>
                            </div>
                            <div className="flex-1 min-w-0 flex items-start justify-between gap-3 pb-1">
                              <div className="min-w-0">
                                <div className="text-sm font-medium text-fg flex items-center gap-2 flex-wrap">
                                  {typeLabel(e.log_type)}
                                  <span className="text-xs text-muted font-normal">{fmtTime(e.occurred_at)}</span>
                                  {e.wellbeing != null && (
                                    <span className="inline-flex items-center gap-0.5 text-xs text-rose-300">
                                      <Heart className="h-3 w-3 fill-current" />{e.wellbeing}/5
                                    </span>
                                  )}
                                </div>
                                {e.note && <div className="text-sm text-fg/80 mt-0.5">{e.note}</div>}
                                {e.logged_by && <div className="text-xs text-muted mt-0.5">by {memberName(e.logged_by)}</div>}
                              </div>
                              {mayEdit(e) && (
                                <div className="flex items-center gap-1 flex-shrink-0 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 focus-within:opacity-100 coarse:opacity-100 transition">
                                  <button onClick={() => openEdit(e)} aria-label={tr('care.edit')} className="p-1.5 rounded-lg text-muted hover:text-fg hover:bg-elevated"><Pencil className="h-4 w-4" /></button>
                                  <button onClick={() => remove(e)} aria-label={tr('care.delete')} className="p-1.5 rounded-lg text-muted hover:text-rose-400 hover:bg-elevated"><Trash2 className="h-4 w-4" /></button>
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {/* Modal */}
      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title={form.id ? tr('care.editCareEntry') : recipientId ? tr('care.logCareFor', { name: memberName(recipientId) ?? '' }) : tr('care.logCare')}>
        <form onSubmit={save} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <Field label={tr('care.type')}>
              {(id) => (
                <Select id={id} value={form.log_type} onChange={(e) => setForm((f) => ({ ...f, log_type: e.target.value as CareLogType }))}>
                  {(Object.keys(CARE_TYPE_KEYS) as CareLogType[]).map((type) => <option key={type} value={type}>{typeLabel(type)}</option>)}
                </Select>
              )}
            </Field>
            <Field label={tr('care.when')}>
              {(id) => <Input id={id} type="datetime-local" value={form.occurred_at} onChange={(e) => setForm((f) => ({ ...f, occurred_at: e.target.value }))} />}
            </Field>
          </div>
          <Field label={tr('care.wellBeing15')} hint={tr('careModule.optionalHowWereTheyDoing')}>
            {(id) => (
              <Select id={id} value={form.wellbeing} onChange={(e) => setForm((f) => ({ ...f, wellbeing: e.target.value }))}>
                <option value="">{tr('care.notRated')}</option>
                <option value="5">{tr('care.5Great')}</option>
                <option value="4">{tr('care.4Good')}</option>
                <option value="3">{tr('care.3Okay')}</option>
                <option value="2">{tr('care.2Poor')}</option>
                <option value="1">{tr('care.1Concerning')}</option>
              </Select>
            )}
          </Field>
          <Field label={tr('care.notes')}>
            {(id) => <Textarea id={id} value={form.note} onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))} placeholder={tr('care.howAreTheyAnythingToFollow')} />}
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setModalOpen(false)}>{tr('care.cancel')}</Button>
            <Button type="submit" disabled={saving}>{saving ? 'Saving…' : form.id ? 'Save changes' : 'Log care'}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
