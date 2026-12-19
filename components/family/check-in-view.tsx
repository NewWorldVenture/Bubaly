'use client';

import { useMemo, useState } from 'react';
import { ShieldCheck, Trash2, MapPin } from 'lucide-react';
import { useApp } from '@/components/app/app-context';
import { useRealtimeQuery } from '@/lib/hooks/use-realtime-query';
import { createClient } from '@/lib/supabase/client';
import { describeDbError, wroteNoRows } from '@/lib/supabase/errors';
import { useToast } from '@/components/ui/toast';
import { useConfirm } from '@/components/ui/confirm';
import { PageHeader } from '@/components/app/page-header';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Avatar } from '@/components/ui/avatar';
import { ErrorState, SkeletonList, EmptyState } from '@/components/ui/states';
import { cn } from '@/lib/utils/cn';
import type { Tables } from '@/lib/database.types';
import { CHECK_IN_STATUS, relTime as relTimeIn } from '@/lib/family/safety';
import { historyInScope, readsEveryonesHistory } from '@/lib/location/history-scope';
import { useLocale, useTranslations } from '@/components/i18n/locale-provider';

type CheckIn = Tables<'safety_check_ins'>;

const ORDER = ['safe', 'on_my_way', 'arrived', 'need_help'] as const;

export function CheckInView() {
  const t = useTranslations();
  const askConfirm = useConfirm();
  // "30m ago" on a safety surface follows the reader.
  const locale = useLocale();
  const relTime = (iso: string) => relTimeIn(iso, new Date(), locale.code);
  const { familyId, userId, members, selfMember, role } = useApp();
  const { success, error: toastError } = useToast();
  const memberById = useMemo(() => new Map(members.map((m) => [m.id, m])), [members]);

  // The held 0516: a parent, an adult or a caregiver reads everyone's
  // check-ins; anyone else their own (a guest too: the held 0509 keeps a
  // guest's own rows). Narrowed before the limit, so a restricted reader's own
  // check-ins are not crowded out and nobody else's reach their browser; with
  // no member record of their own there is nothing of theirs to read.
  const seesEveryones = readsEveryonesHistory(role);
  const selfId = selfMember?.id ?? null;
  const { data: rows, loading, error, refresh } = useRealtimeQuery<CheckIn>({
    table: 'safety_check_ins', familyId, deps: [familyId, role, selfId],
    fetcher: (sb) => {
      if (!seesEveryones && !selfId) return Promise.resolve({ data: [] as CheckIn[], error: null });
      const query = sb.from('safety_check_ins').select('*').eq('family_id', familyId);
      return (seesEveryones ? query : query.eq('member_id', selfId!)).order('created_at', { ascending: false }).limit(100);
    },
  });
  const visible = useMemo(() => historyInScope(rows ?? [], role, selfMember?.id), [rows, role, selfMember]);

  const [place, setPlace] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  async function checkIn(status: string) {
    setBusy(status);
    // Best-effort: attach the device's current coordinates if the user allows it.
    let coords: { latitude: number; longitude: number } | null = null;
    try {
      coords = await new Promise((resolve) => {
        if (!navigator.geolocation) return resolve(null);
        navigator.geolocation.getCurrentPosition(
          (p) => resolve({ latitude: p.coords.latitude, longitude: p.coords.longitude }),
          () => resolve(null), { timeout: 4000 },
        );
      });
    } catch { /* ignore */ }
    const { error } = await createClient().from('safety_check_ins').insert({
      family_id: familyId, member_id: selfMember?.id ?? null, status,
      place_label: place.trim() || null, note: note.trim() || null,
      latitude: coords?.latitude ?? null, longitude: coords?.longitude ?? null, created_by: userId,
    });
    setBusy(null);
    if (error) return toastError(describeDbError(error));
    success(t('checkInView.checkedIn'));
    setPlace(''); setNote('');
    // safety_check_ins is not in the realtime publication, so nothing re-reads
    // the feed on its own: without this the new check-in waits for a reload.
    void refresh();
  }

  async function remove(c: CheckIn) {
    if (!(await askConfirm({ title: t('checkInView.deleteCheckInQ'), body: t('confirm.cannotBeUndone') }))) return;
    // RLS filters a DELETE rather than refusing it, so without `.select('id')`
    // a row this member may not remove returns `error: null` and the module
    // reports success over a record that is still there. 0431 establishes a
    // check-in's "self" by created_by as well as member_id, so another member's
    // check-in is filtered out rather than refused. Audit C1-S9-84.
    const { data: removed, error } = await createClient().from('safety_check_ins').delete()
      .eq('id', c.id).eq('family_id', familyId).select('id');
    if (error) toastError(describeDbError(error));
    else if (wroteNoRows(removed)) toastError(t('errors.thatChangeWasNotSaved'));
    else void refresh();
  }

  return (
    <div className="module-page">
      <PageHeader title={t('checkIn.checkIn')} description={t('checkInView.letEveryoneKnowYouRe')} />

      {/* Composer */}
      <div className="rounded-2xl border border-border bg-surface/40 p-4 sm:p-5">
        <div className="mb-3 grid gap-2 sm:grid-cols-2">
          <Input value={place} onChange={(e) => setPlace(e.target.value)} placeholder={t('checkIn.whereAreYouOptional')} />
          <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('checkIn.addANoteOptional')} />
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {ORDER.map((s) => {
            const meta = CHECK_IN_STATUS[s];
            return (
              <button key={s} onClick={() => checkIn(s)} disabled={busy !== null}
                className={cn('flex flex-col items-center gap-1 rounded-xl border border-border p-3 text-sm font-semibold transition hover:border-brand/40 hover:bg-elevated disabled:opacity-50')}>
                <span className="text-xl">{meta.emoji}</span>
                {meta.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Feed */}
      {!seesEveryones && <p className="text-xs text-muted">{t('checkInView.onlyYourOwnCheckIns')}</p>}
      {loading ? <SkeletonList /> : error ? <ErrorState message={t('checkInView.couldNotLoadFamilyCheck')} onRetry={refresh} /> : visible.length === 0 ? (
        <EmptyState icon={ShieldCheck} title={t('checkIn.noCheckInsYet')} description={t('checkInView.tapAStatusAboveTo')} />
      ) : (
        <div className="space-y-2">
          {visible.map((c) => {
            const m = c.member_id ? memberById.get(c.member_id) : null;
            const meta = CHECK_IN_STATUS[c.status] ?? CHECK_IN_STATUS.safe;
            const mine = c.created_by === userId;
            return (
              <div key={c.id} className="group flex items-center gap-3 rounded-xl border border-border bg-surface/40 px-3 py-2.5">
                {m ? <Avatar name={m.display_name} color={m.color} size={36} /> : <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-elevated text-muted"><ShieldCheck className="h-4 w-4" /></span>}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm">
                    <span className="font-semibold">{m?.display_name ?? 'Member'}</span>{' '}
                    <span className={cn('rounded-full px-1.5 py-0.5 text-[11px] font-semibold', meta.tint)}>{meta.emoji} {meta.label}</span>
                  </p>
                  <p className="truncate text-xs text-muted">
                    {[c.place_label, c.note].filter(Boolean).join(' · ')}
                    {(c.place_label || c.note) ? ' · ' : ''}{relTime(c.created_at)}
                    {c.latitude != null && <a href={`https://maps.google.com/?q=${c.latitude},${c.longitude}`} target="_blank" rel="noreferrer" className="ml-1 inline-flex items-center gap-0.5 text-brand-text"><MapPin className="h-3 w-3" /> map</a>}
                  </p>
                </div>
                {mine && <button onClick={() => remove(c)} className="rounded-lg p-1.5 text-muted opacity-100 sm:opacity-0 transition hover:text-danger sm:group-hover:opacity-100 focus-visible:opacity-100 coarse:opacity-100" aria-label={t('checkInView.delete')}><Trash2 className="h-4 w-4" /></button>}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

