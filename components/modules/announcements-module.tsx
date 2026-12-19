'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Megaphone, Plus, Pin, PinOff, Trash2, Check, Users } from 'lucide-react';
import { useApp } from '@/components/app/app-context';
import { useRealtimeQuery } from '@/lib/hooks/use-realtime-query';
import { createClient } from '@/lib/supabase/client';
import { describeDbError, wroteNoRows } from '@/lib/supabase/errors';
import { useToast } from '@/components/ui/toast';
import { useConfirm } from '@/components/ui/confirm';
import { Modal } from '@/components/ui/modal';
import { Input, Textarea, Field } from '@/components/ui/input';
import { Avatar } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { SkeletonList, ErrorState, EmptyState } from '@/components/ui/states';
import { PageHeader } from '@/components/app/page-header';
import { AiInsight } from '@/components/ai/ai-insight';
import { isAdmin } from '@/lib/constants/roles';
import { useFormat } from '@/components/i18n/use-format';
import type { Tables } from '@/lib/database.types';
import { useTranslations } from '@/components/i18n/locale-provider';

type Announcement = Tables<'family_announcements'>;
type Read = Tables<'announcement_reads'>;

export function AnnouncementsModule() {
  const { fmtDateTime } = useFormat();
  const t = useTranslations();
  const askConfirm = useConfirm();
  const { familyId, userId, role, members, selfMember } = useApp();
  const admin = isAdmin(role);
  const { success, error: toastError } = useToast();
  const memberById = useMemo(() => new Map(members.map((m) => [m.id, m])), [members]);
  const activeMembers = members.filter((m) => m.is_active).length;

  const { data: announcements, loading: announcementsLoading, error: announcementsError, refresh: refreshAnnouncements } = useRealtimeQuery<Announcement>({
    table: 'family_announcements', familyId, deps: [familyId],
    fetcher: (sb) => sb.from('family_announcements').select('*').eq('family_id', familyId)
      .order('is_pinned', { ascending: false }).order('created_at', { ascending: false }),
  });
  const { data: reads, loading: readsLoading, error: readsError, refresh: refreshReads } = useRealtimeQuery<Read>({
    table: 'announcement_reads', familyId, deps: [familyId],
    fetcher: (sb) => sb.from('announcement_reads').select('*').eq('family_id', familyId),
  });

  const loading = announcementsLoading || readsLoading;
  const error = announcementsError || readsError;
  const refresh = () => { void refreshAnnouncements(); void refreshReads(); };

  const readsByAnnouncement = useMemo(() => {
    const m = new Map<string, Read[]>();
    for (const r of reads ?? []) {
      const arr = m.get(r.announcement_id) ?? [];
      arr.push(r); m.set(r.announcement_id, arr);
    }
    return m;
  }, [reads]);

  const [showCompose, setShowCompose] = useState(false);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [pinned, setPinned] = useState(false);
  const composer = useMemo(() => ({ familyId, userId, active: false, instance: 0, revision: 0, pending: null as symbol | null }), [familyId, userId]);
  const currentComposer = useRef(composer);
  currentComposer.current = composer;
  const [pending, setPending] = useState<{ owner: typeof composer; instance: number; token: symbol } | null>(null);
  const saving = pending?.owner === composer && pending.instance === composer.instance && pending.token === composer.pending;

  useEffect(() => {
    composer.active = true;
    return () => { composer.active = false; composer.instance += 1; composer.pending = null; };
  }, [composer]);

  function showComposer(open: boolean) {
    composer.instance += 1;
    composer.pending = null;
    setPending(null);
    setShowCompose(open);
  }

  // Auto-mark unread announcements as read for the current member.
  // A query builder only runs when awaited: a bare `void builder` never sent
  // the upsert. Neither table is in the realtime publication, so the read
  // count is re-read here; `marking` holds what is in flight or already sent,
  // so a read that comes back without this member's rows cannot loop.
  const marking = useRef(new Set<string>());
  const latestRefreshReads = useRef(refreshReads);
  latestRefreshReads.current = refreshReads;
  useEffect(() => {
    if (!selfMember || !announcements || !reads) return;
    const mine = new Set((reads).filter((r) => r.member_id === selfMember.id).map((r) => r.announcement_id));
    const keyOf = (id: string) => `${familyId}:${selfMember.id}:${id}`;
    const unread = announcements.filter((a) => !mine.has(a.id) && !marking.current.has(keyOf(a.id)));
    if (unread.length === 0) return;
    const keys = unread.map((a) => keyOf(a.id));
    for (const key of keys) marking.current.add(key);
    const supabase = createClient();
    void Promise.resolve(supabase.from('announcement_reads').upsert(
      unread.map((a) => ({ announcement_id: a.id, family_id: familyId, member_id: selfMember.id })),
      { onConflict: 'announcement_id,member_id' },
    )).then(({ error: err }) => {
      if (err) { for (const key of keys) marking.current.delete(key); return; }
      void latestRefreshReads.current();
    }, () => { for (const key of keys) marking.current.delete(key); });
  }, [announcements, reads, selfMember, familyId]);

  async function post(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim() || !composer.active || composer.pending) return;
    const token = Symbol('announcement post');
    const { instance, revision } = composer;
    composer.pending = token;
    setPending({ owner: composer, instance, token });
    const ownsDraft = () => composer.active && currentComposer.current === composer
      && composer.instance === instance && composer.pending === token && composer.revision === revision;
    try {
      const supabase = createClient();
      const { error: err } = await supabase.from('family_announcements').insert({
        family_id: familyId, author_id: userId, author_member_id: selfMember?.id ?? null,
        title: title.trim(), body: body.trim() || null, is_pinned: pinned,
      });
      // family_announcements has no realtime event: the board re-reads what it wrote.
      if (!err) void refreshAnnouncements();
      if (!ownsDraft()) return;
      if (err) return toastError(describeDbError(err));
      success(t('announcementsModule.announcementPosted'));
      setTitle(''); setBody(''); setPinned(false); showComposer(false);
    } catch (cause) {
      if (ownsDraft()) toastError(describeDbError(cause));
    } finally {
      // An old completion must not release a newer composer's pending post.
      if (composer.pending === token) {
        composer.pending = null;
        if (composer.active && currentComposer.current === composer) {
          setPending(previous => previous?.token === token ? null : previous);
        }
      }
    }
  }

  async function togglePin(a: Announcement) {
    const supabase = createClient();
    // Under RLS a refused row comes back with no error and zero rows, which this used to report as done. Audit C1-S9-86.
    const { data: updated, error: err } = await supabase.from('family_announcements').update({ is_pinned: !a.is_pinned }).eq('id', a.id).eq('family_id', familyId).select('id');
    if (err) toastError(describeDbError(err));
    else if (wroteNoRows(updated)) toastError(t('errors.thatChangeWasNotSaved'));
    else void refreshAnnouncements();
  }

  async function remove(a: Announcement) {
    if (!(await askConfirm({ title: t('confirm.deleteNamed', { name: a.title }), body: t('confirm.cannotBeUndone') }))) return;
    const supabase = createClient();
    const { data: removed, error: err } = await supabase.from('family_announcements').delete().eq('id', a.id).eq('family_id', familyId).select('id');
    if (err) toastError(describeDbError(err));
    else if (wroteNoRows(removed)) toastError(t('errors.thatChangeWasNotSaved'));
    else { success(t('announcementsModule.announcementRemoved')); void refreshAnnouncements(); }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title={t('announcements.announcements')}
        description={t('announcementsModule.broadcastUpdatesToTheWhole')}
        action={
          <div className="flex items-center gap-2">
            <AiInsight kind="announcements" iconOnly />
            {admin && <Button onClick={() => showComposer(true)}><Plus className="h-4 w-4" /> New</Button>}
          </div>
        }
      />

      {loading ? (
        <SkeletonList />
      ) : error ? (
        <ErrorState message={t('announcementsModule.couldNotLoadAnnouncementsRefresh')} onRetry={refresh} />
      ) : (announcements ?? []).length === 0 ? (
        <EmptyState
          icon={Megaphone}
          title={t('announcements.noAnnouncementsYet')}
          description={admin ? t('uiText.postTheFirstFamilyUpdateEveryoneWill') : t('uiText.familyUpdatesFromYourParentsWillAppear')}
        />
      ) : (
        <ul className="space-y-3">
          {(announcements ?? []).map((a) => {
            const author = a.author_member_id ? memberById.get(a.author_member_id) : undefined;
            const readCount = readsByAnnouncement.get(a.id)?.length ?? 0;
            return (
              <li key={a.id} className="rounded-2xl border border-border bg-surface/40 p-4">
                <div className="flex items-start gap-3">
                  {author ? <Avatar name={author.display_name} color={author.color} size={36} /> : <div className="grid h-9 w-9 place-items-center rounded-full bg-brand/15 text-brand-text"><Megaphone className="h-4 w-4" /></div>}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <p className="font-semibold">{a.title}</p>
                      {a.is_pinned && <Pin className="h-3.5 w-3.5 text-amber-400" />}
                    </div>
                    {a.body && <p className="mt-1 whitespace-pre-wrap text-sm text-fg/90">{a.body}</p>}
                    <div className="mt-2 flex items-center gap-3 text-xs text-muted">
                      <span>{author?.display_name ?? 'Family'} · {fmtDateTime(a.created_at)}</span>
                      <span className="inline-flex items-center gap-1"><Users className="h-3 w-3" />{readCount}/{activeMembers} read</span>
                    </div>
                  </div>
                  {admin && (
                    <div className="flex shrink-0 gap-1">
                      <button onClick={() => togglePin(a)} title={a.is_pinned ? t('dialogTitle.unpin') : t('dialogTitle.pin')} className="rounded-lg p-1.5 text-muted hover:bg-elevated hover:text-fg">
                        {a.is_pinned ? <PinOff className="h-4 w-4" /> : <Pin className="h-4 w-4" />}
                      </button>
                      <button onClick={() => remove(a)} title={t('announcements.delete')} className="rounded-lg p-1.5 text-muted hover:bg-elevated hover:text-danger">
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <Modal open={showCompose} onClose={() => showComposer(false)} title={t('announcements.newAnnouncement')}>
        <form onSubmit={post} className="space-y-4">
          <Field label={t('announcements.title')} required>{(id) => <Input id={id} value={title} onChange={(e) => { composer.revision += 1; setTitle(e.target.value); }} placeholder={t('announcements.eGEarlyDismissalFriday')} required />}</Field>
          <Field label={t('announcements.details')}>{(id) => <Textarea id={id} value={body} onChange={(e) => { composer.revision += 1; setBody(e.target.value); }} rows={4} placeholder={t('announcements.addAnyDetails')} />}</Field>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={pinned} onChange={(e) => { composer.revision += 1; setPinned(e.target.checked); }} className="h-4 w-4 accent-[var(--brand)]" />
            {t('announcements.pinToTop')}
          </label>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => showComposer(false)}>{t('announcements.cancel')}</Button>
            <Button type="submit" loading={saving}><Check className="h-4 w-4" /> {t('announcements.post')}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
