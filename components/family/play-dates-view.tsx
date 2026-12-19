'use client';

import { useMemo, useState } from 'react';
import { Heart, Plus, Trash2, MapPin, Clock, Phone, Users } from 'lucide-react';
import { useApp } from '@/components/app/app-context';
import { useRealtimeQuery } from '@/lib/hooks/use-realtime-query';
import { isManager } from '@/lib/constants/roles';
import { useToast } from '@/components/ui/toast';
import { PageHeader } from '@/components/app/page-header';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { Input, Field, Select, Textarea } from '@/components/ui/input';
import { Avatar } from '@/components/ui/avatar';
import { ErrorState, SkeletonList, EmptyState } from '@/components/ui/states';
import { cn } from '@/lib/utils/cn';
import type { Tables } from '@/lib/database.types';
import { splitPlayDates, PLAY_DATE_STATUS, fmtDateTime as fmtDateTimeIn } from '@/lib/family/safety';
import { useLocale, useTranslations } from '@/components/i18n/locale-provider';
import { createPlayDateAction, deletePlayDateAction, setPlayDateStatusAction } from '@/app/(app)/dashboard/family/play-dates/actions';

type PlayDate = Tables<'play_dates'>;

const STATUS_FLOW: Record<string, string> = { planned: 'confirmed', confirmed: 'completed' };

export function PlayDatesView() {
  const t = useTranslations();
  // The date and clock follow the reader.
  const locale = useLocale();
  const fmtDateTime = (iso: string) => fmtDateTimeIn(iso, locale.code);
  const { familyId, userId, members, role } = useApp();
  const { success, error: toastError } = useToast();
  const memberById = useMemo(() => new Map(members.map((m) => [m.id, m])), [members]);
  // A guest views the family's play dates and does not arrange them (0464);
  // calling one off or deleting it is a manager's or its author's. The server
  // actions hold the same rules; these only stop offering what they refuse.
  const readOnly = role === 'guest';
  const canCallOff = (pd: PlayDate) => !readOnly && (isManager(role) || pd.created_by === userId);

  const { data: rows, loading, error, refresh } = useRealtimeQuery<PlayDate>({
    table: 'play_dates', familyId, deps: [familyId],
    fetcher: (sb) => sb.from('play_dates').select('*').eq('family_id', familyId).order('starts_at', { ascending: true }),
  });

  const { upcoming, past } = useMemo(() => splitPlayDates(rows ?? []), [rows]);
  const [form, setForm] = useState(false);

  // The writes are server actions (app/(app)/dashboard/family/play-dates/
  // actions.ts). Each confirms the row it changed, so a refused or vanished
  // play date answers "That change wasn't saved", never "Updated" (C1-S9-84).
  async function setStatus(pd: PlayDate, status: string) {
    const res = await setPlayDateStatusAction(pd.id, status);
    if (!res.ok) { toastError(res.error); return; }
    success(t('playDatesView.updated'));
    void refresh();
  }
  async function remove(id: string) {
    if (!confirm(t('playDatesView.deleteThisPlayDate'))) return;
    const res = await deletePlayDateAction(id);
    if (!res.ok) { toastError(res.error); return; }
    success(t('playDatesView.deleted'));
    void refresh();
  }

  const Card = ({ pd }: { pd: PlayDate }) => {
  const t = useTranslations();
    const kid = pd.member_id ? memberById.get(pd.member_id) : null;
    const meta = PLAY_DATE_STATUS[pd.status] ?? PLAY_DATE_STATUS.planned;
    const next = STATUS_FLOW[pd.status];
    return (
      <div className="group rounded-2xl border border-border bg-surface/40 p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-3">
            {kid ? <Avatar name={kid.display_name} color={kid.color} size={40} /> : <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-pink-500/15 text-pink-300"><Heart className="h-5 w-5" /></span>}
            <div className="min-w-0">
              <p className="truncate font-semibold">{pd.title}</p>
              {pd.with_kids && <p className="truncate text-xs text-muted">with {pd.with_kids}</p>}
              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                <span className="inline-flex items-center gap-1"><Clock className="h-3.5 w-3.5" /> {fmtDateTime(pd.starts_at)}</span>
                {pd.location && <span className="inline-flex items-center gap-1"><MapPin className="h-3.5 w-3.5" /> {pd.location}</span>}
                {pd.contact_phone && <a href={`tel:${pd.contact_phone}`} className="inline-flex items-center gap-1 text-brand-text"><Phone className="h-3.5 w-3.5" /> {pd.contact_name || pd.contact_phone}</a>}
              </div>
            </div>
          </div>
          <span className={cn('shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold', meta.tint)}>{meta.label}</span>
        </div>
        {pd.notes && <p className="mt-2 text-sm text-muted">{pd.notes}</p>}
        {!readOnly && (
          <div className="mt-3 flex items-center gap-2">
            {next && <Button size="sm" variant="outline" onClick={() => setStatus(pd, next)}>{t(next === 'confirmed' ? 'playDates.markConfirmed' : 'playDates.markCompleted')}</Button>}
            {canCallOff(pd) && pd.status !== 'cancelled' && pd.status !== 'completed' && <Button size="sm" variant="ghost" onClick={() => setStatus(pd, 'cancelled')}>{t('playDates.cancel')}</Button>}
            {canCallOff(pd) && <button onClick={() => remove(pd.id)} className="ml-auto rounded-lg p-1.5 text-muted transition hover:text-danger" aria-label={t('playDates.delete')}><Trash2 className="h-4 w-4" /></button>}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="module-page">
      <PageHeader title={t('playDates.playDates')} description={t('playDatesView.scheduleAndTrackTheKids')}
        action={readOnly ? undefined : <Button onClick={() => setForm(true)}><Plus className="h-4 w-4" /> {t('playDates.schedulePlayDate')}</Button>} />

      {loading ? <SkeletonList /> : error ? <ErrorState message={t('playDatesView.couldNotLoadPlayDates')} onRetry={refresh} /> : (rows ?? []).length === 0 ? (
        <EmptyState icon={Heart} title={t('playDates.noPlayDatesYet')} description={t('playDatesView.scheduleAPlayDateTo')}
          action={readOnly ? undefined : <Button onClick={() => setForm(true)}><Plus className="h-4 w-4" /> {t('playDates.schedulePlayDate')}</Button>} />
      ) : (
        <div className="space-y-6">
          <section>
            <h2 className="mb-3 text-sm font-bold uppercase tracking-wide text-muted">{t('playDates.upcoming')}</h2>
            {upcoming.length === 0 ? <p className="rounded-2xl border border-dashed border-border bg-surface/30 px-4 py-8 text-center text-sm text-muted">{t('playDates.nothingComingUpScheduleOne')}</p>
              : <div className="grid gap-3 sm:grid-cols-2">{upcoming.map((pd) => <Card key={pd.id} pd={pd} />)}</div>}
          </section>
          {past.length > 0 && (
            <section>
              <h2 className="mb-3 text-sm font-bold uppercase tracking-wide text-muted">{t('playDates.past')}</h2>
              <div className="grid gap-3 sm:grid-cols-2">{past.map((pd) => <Card key={pd.id} pd={pd} />)}</div>
            </section>
          )}
        </div>
      )}

      {form && !readOnly && <PlayDateModal members={members} onClose={() => setForm(false)} onSaved={() => { void refresh(); }} />}
    </div>
  );
}

function PlayDateModal({ members, onClose, onSaved }: { members: Tables<'family_members'>[]; onClose: () => void; onSaved: () => void }) {
  const t = useTranslations();
  const { success, error: toastError } = useToast();
  const [saving, setSaving] = useState(false);
  const [v, setV] = useState({ title: '', member_id: '', with_kids: '', location: '', starts_at: '', contact_name: '', contact_phone: '', notes: '' });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!v.title.trim() || !v.starts_at) return toastError(t('playDatesView.addATitleAndDate'));
    setSaving(true);
    // The family and the author are the session's, set by the action.
    const res = await createPlayDateAction({
      title: v.title.trim(), member_id: v.member_id || null,
      with_kids: v.with_kids.trim() || null, location: v.location.trim() || null,
      starts_at: new Date(v.starts_at).toISOString(), contact_name: v.contact_name.trim() || null,
      contact_phone: v.contact_phone.trim() || null, notes: v.notes.trim() || null,
    });
    setSaving(false);
    if (!res.ok) return toastError(res.error);
    success(t('playDatesView.playDateScheduled'));
    onSaved();
    onClose();
  }

  return (
    <Modal open onClose={onClose} title={t('playDates.schedulePlayDate')}>
      <form onSubmit={submit} className="space-y-4">
        <Field label={t('playDates.title')}>{(id) => <Input id={id} value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} placeholder={t('playDatesView.playdateAtThePark')} required autoFocus />}</Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('playDates.child')}>{(id) => <Select id={id} value={v.member_id} onChange={(e) => setV({ ...v, member_id: e.target.value })}><option value="">—</option>{members.map((m) => <option key={m.id} value={m.id}>{m.display_name}</option>)}</Select>}</Field>
          <Field label={t('playDates.when')}>{(id) => <Input id={id} type="datetime-local" value={v.starts_at} onChange={(e) => setV({ ...v, starts_at: e.target.value })} required />}</Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('playDates.with')} hint={t('playDatesView.friends')}>{(id) => <Input id={id} value={v.with_kids} onChange={(e) => setV({ ...v, with_kids: e.target.value })} placeholder={t('playDatesView.emmaLiam')} />}</Field>
          <Field label={t('playDates.location')} hint={t('playDatesView.optional')}>{(id) => <Input id={id} value={v.location} onChange={(e) => setV({ ...v, location: e.target.value })} placeholder={t('playDatesView.riversidePark')} />}</Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('playDates.contactName')} hint={t('playDatesView.optional')}>{(id) => <Input id={id} value={v.contact_name} onChange={(e) => setV({ ...v, contact_name: e.target.value })} placeholder={t('playDatesView.sarahSMom')} />}</Field>
          <Field label={t('playDates.contactPhone')} hint={t('playDatesView.optional')}>{(id) => <Input id={id} value={v.contact_phone} onChange={(e) => setV({ ...v, contact_phone: e.target.value })} placeholder="(555) 123-4567" />}</Field>
        </div>
        <Field label={t('playDates.notes')} hint={t('playDatesView.optional')}>{(id) => <Textarea id={id} value={v.notes} onChange={(e) => setV({ ...v, notes: e.target.value })} rows={2} placeholder={t('playDatesView.bringSunscreenAndASnack')} />}</Field>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>{t('playDates.cancel')}</Button>
          <Button type="submit" loading={saving} disabled={!v.title.trim() || !v.starts_at}>{t('playDates.schedule')}</Button>
        </div>
      </form>
    </Modal>
  );
}

