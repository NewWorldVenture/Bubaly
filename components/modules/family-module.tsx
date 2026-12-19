'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { firstName } from '@/lib/utils/format';
import Link from 'next/link';
import {
  Bot, Cake, Calendar as CalendarIcon, Copy, CreditCard, Clock, Edit3, FileText, HeartPulse,
  Home, MoreHorizontal, Plus, Shield, ShieldCheck, Sparkles, Trash2, UserPlus,
  Users, Wifi, Phone as PhoneIcon, ChevronRight, Activity, Settings as SettingsIcon,
} from 'lucide-react';
import { useApp } from '@/components/app/app-context';
import { createClient } from '@/lib/supabase/client';
import { settle, settleAll } from '@/lib/supabase/settle';
import { describeDbError } from '@/lib/supabase/errors';
import { useToast } from '@/components/ui/toast';
import { Modal } from '@/components/ui/modal';
import { Input, Field, Select } from '@/components/ui/input';
import { Avatar } from '@/components/ui/avatar';
import { SkeletonList, ErrorState } from '@/components/ui/states';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/app/page-header';
import { cn } from '@/lib/utils/cn';
import { MANAGER_ROLES, assignableMemberRoles, canRemoveMember, rolesForAKidLogin, type MemberRole } from '@/lib/constants/roles';
import type { Tables } from '@/lib/database.types';
import { usePlural, useTranslations } from '@/components/i18n/locale-provider';
import { useFamilyClock, useFormat, type FamilyClock, useFamilyCalendarToday } from '@/components/i18n/use-format';
import type { Format } from '@/lib/utils/format';
import { isValidTimezone } from '@/lib/time/zoned';
import { localDayKey } from '@/lib/time/local-day';
import { ageOn, nextBirthday } from '@/lib/utils/birthday';
import { FamilyMediaImg } from '@/components/media/family-media-img';
import { addFamilyMemberAction, removeFamilyMemberAction, updateFamilyMemberAction } from '@/app/(app)/family/member-actions';

type Family = Tables<'families'>;
type Member = Tables<'family_members'>;
type CalEvent = Pick<Tables<'calendar_events'>, 'id' | 'title' | 'starts_at' | 'ends_at' | 'all_day' | 'assignee_id'>;
type Album = Pick<Tables<'family_albums'>, 'id' | 'name' | 'cover_url' | 'kind' | 'created_at'>;

// ── Helpers ─────────────────────────────────────────────────────────────────
const ROLE_LABEL_KEY: Record<MemberRole, string> = {
  parent: 'familyModule.role.parent', adult: 'familyModule.role.adult', teen: 'familyModule.role.teen',
  child: 'familyModule.role.kid', caregiver: 'familyModule.role.caregiver', guest: 'familyModule.role.guest',
};
function roleBadge(role: MemberRole): { labelKey: string; cls: string; icon: typeof ShieldCheck } {
  if (role === 'parent') return { labelKey: 'familyModule.badge.admin', cls: 'text-emerald-400', icon: ShieldCheck };
  if (role === 'adult' || role === 'caregiver') return { labelKey: 'familyModule.role.adult', cls: 'text-blue-400', icon: Shield };
  return { labelKey: 'familyModule.badge.kidAccount', cls: 'text-sky-400', icon: Shield };
}
/** `today` is the family's calendar day (clock.calendarToday()), not the device's. */
function memberAge(birthday: string | null, today: Date): number | null {
  const age = ageOn(birthday, today);
  return age !== null && age >= 0 && age < 130 ? age : null;
}
function inLabel(days: number): string {
  if (days === 0) return 'Today';
  if (days === 1) return 'in 1 day';
  if (days < 30) return `in ${days} days`;
  const months = Math.round(days / 30);
  return months <= 1 ? 'in 1 month' : `in ${months} months`;
}
// Today, Tomorrow and every clock are the FAMILY's (TIME-003).
const fmtRelDayWith = (format: Format, clock: FamilyClock) => (iso: string): string => {
  const day = clock.dayKeyOf(iso);
  if (day === clock.todayKey()) return 'Today';
  if (day === clock.wallKey(clock.addDays(clock.wallToday(), 1))) return 'Tomorrow';
  return format.fmtDate(iso, 'MMM d');
};
function planLabel(level: number): string {
  return level >= 2 ? 'Family+' : level === 1 ? 'Family Basic' : 'Free';
}
function shortLocation(address: string | null): string | null {
  if (!address) return null;
  const parts = address.split(',').map((p) => p.trim()).filter(Boolean);
  if (parts.length >= 3) return `${parts[1]}, ${parts[2].split(' ')[0]}`;
  if (parts.length === 2) return parts[1];
  return parts[0] ?? null;
}

export function FamilyModule() {
  const format = useFormat();
  const clock = useFamilyClock();
  const fmtRelDay = fmtRelDayWith(format, clock);
  const fmtTime = (iso: string): string => format.fmtTime(iso);
  const fmtDate = (iso: string): string => format.fmtDate(iso, 'MMM d, yyyy');
  const t = useTranslations();
  const plural = usePlural();
  const { familyId, userId, role, members, refreshMembers, planLevel } = useApp();
  const { success, error: toastError } = useToast();
  const canManage = MANAGER_ROLES.includes(role);

  const [family, setFamily] = useState<Family | null>(null);
  const [sub, setSub] = useState<{ plan: string; current_period_end: string | null } | null>(null);
  const [events, setEvents] = useState<CalEvent[]>([]);
  const [highlights, setHighlights] = useState<Album[]>([]);
  const [counts, setCounts] = useState({ contacts: 0, documents: 0, notes: 0, medical: 0, credentials: 0 });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [showAllMembers, setShowAllMembers] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [editMember, setEditMember] = useState<Member | null>(null);
  const [removeMember, setRemoveMember] = useState<Member | null>(null);
  const [menuId, setMenuId] = useState<string | null>(null);

  // Escape closes the menu.
  //
  // Its click-outside scrim is `aria-hidden` with `tabIndex={-1}`, which is the
  // honest description of a mouse-only dismiss — and which also silences
  // `click-events-have-key-events` and `no-static-element-interactions`, the two
  // rules that were pointing at the gap. With the rules quiet and no Escape
  // path, a keyboard user could open this menu and had no way out of it but to
  // pick something. Same shape as components/app/ai-orb.tsx:39.
  useEffect(() => {
    if (!(menuId !== null)) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenuId(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menuId]);

  const load = useCallback(async () => {
    const sb = createClient();
    const nowIso = new Date().toISOString();
    try {
      const [fam, subRes, evRes, alRes, cContacts, cDocs, cNotes, cMedical, cCreds] = await settleAll([
        sb.from('families').select('*').eq('id', familyId).maybeSingle(),
        sb.from('subscriptions').select('plan, current_period_end').eq('family_id', familyId).maybeSingle(),
        sb.from('calendar_events').select('id, title, starts_at, ends_at, all_day, assignee_id').eq('family_id', familyId).gte('starts_at', nowIso).order('starts_at').limit(4),
        sb.from('family_albums').select('id, name, cover_url, kind, created_at').eq('family_id', familyId).order('created_at', { ascending: false }).limit(12),
        sb.from('family_contacts').select('id', { count: 'exact', head: true }).eq('family_id', familyId).eq('is_emergency', true),
        sb.from('documents').select('id', { count: 'exact', head: true }).eq('family_id', familyId),
        sb.from('notes').select('id', { count: 'exact', head: true }).eq('family_id', familyId),
        sb.from('medical_profiles').select('id', { count: 'exact', head: true }).eq('family_id', familyId),
        sb.from('family_credentials').select('id', { count: 'exact', head: true }).eq('family_id', familyId).is('deleted_at', null),
      ]);
      // Supabase query errors do NOT throw — they resolve as { data: null, error }
      // — so the surrounding try/catch never catches them and the ErrorState below
      // was dead code for the most common failure. Surface a failed PRIMARY read
      // (the family row: name/address/cover/code) instead of a degraded "Your
      // Family / Not set" hub. Secondary reads (sub/counts) stay degraded.
      if (fam.error) { setLoadError('Could not load your family hub. Refresh and try again.'); return; }
      setFamily(fam.data ?? null);
      setSub(subRes.data ?? null);
      setEvents((evRes.data ?? []) as CalEvent[]);
      const albums = (alRes.data ?? []) as Album[];
      const hl = albums.filter((a) => a.kind === 'highlight');
      setHighlights((hl.length ? hl : albums).slice(0, 4));
      setCounts({
        contacts: cContacts.count ?? 0, documents: cDocs.count ?? 0,
        notes: cNotes.count ?? 0, medical: cMedical.count ?? 0, credentials: cCreds.count ?? 0,
      });
      setLoadError(null);
    } catch {
      setLoadError('Could not load your family hub.');
    } finally {
      setLoading(false);
    }
  }, [familyId]);

  useEffect(() => { void load(); }, [load]);

  // nextBirthday reads a Date's LOCAL calendar fields: hand it the FAMILY's day
  // in that convention (TIME-003), and read its answer back the same way.
  const now = useFamilyCalendarToday();
  const activeMembers = useMemo(() => members.filter((m) => m.is_active), [members]);
  const memberById = useMemo(() => new Map(members.map((m) => [m.id, m])), [members]);

  const birthdays = useMemo(() =>
    activeMembers
      .map((m) => ({ m, nb: nextBirthday(m.birthday, now) }))
      .filter((x): x is { m: Member; nb: NonNullable<ReturnType<typeof nextBirthday>> } => x.nb !== null)
      .sort((a, b) => a.nb.inDays - b.nb.inDays)
      .slice(0, 4),
    [activeMembers, now]);

  const visibleMembers = showAllMembers ? activeMembers : activeMembers.slice(0, 12);

  // can_manage_family() — the USING and WITH CHECK clause of fm_update, fm_insert
  // and fm_delete — is true only for an ACTIVE parent/adult. Demote, deactivate
  // or remove the last one and every household write evaluates false for
  // everybody, with no way back from inside the product. Migration 0299 refuses
  // it in the database, which is where the real guard has to live because these
  // are direct PostgREST writes. This hides the menu so the screen stops
  // offering an action the database will reject.
  const managerCount = activeMembers.filter((m) => MANAGER_ROLES.includes(m.role)).length;
  const isLastManager = (m: typeof activeMembers[number]) =>
    managerCount <= 1 && MANAGER_ROLES.includes(m.role);
  // Who may open a member's bot: the member themselves, and a parent for
  // anyone (getMemberBotAction answers the same; an adult opening another
  // member's would be told it was not found).
  const canOpenBot = (m: typeof activeMembers[number]) => role === 'parent' || (!!m.user_id && m.user_id === userId);

  if (loading) return <SkeletonList />;
  if (loadError) return <ErrorState message={loadError} onRetry={() => { setLoading(true); void load(); }} />;

  const famName = family?.name ?? 'Your Family';
  const location = shortLocation(family?.address ?? null);
  const planName = sub?.plan ? prettyPlan(sub.plan) : planLabel(planLevel);

  async function copyCode() {
    if (!family?.family_code) return;
    try { await navigator.clipboard.writeText(family.family_code); success(t('familyModule.familyCodeCopied')); }
    catch { toastError(t('familyModule.couldNotCopyTheCode')); }
  }

  const sharedCards = [
    { icon: PhoneIcon, tint: 'bg-rose-500/15 text-rose-400', id: 'emergencyContacts', count: counts.contacts, href: '/dashboard/contacts' },
    { icon: FileText, tint: 'bg-blue-500/15 text-blue-400', id: 'importantDocuments', count: counts.documents, href: '/dashboard/documents' },
    { icon: Shield, tint: 'bg-emerald-500/15 text-emerald-400', id: 'familyRules', count: counts.notes, href: '/dashboard/notes' },
    { icon: Wifi, tint: 'bg-orange-500/15 text-orange-400', id: 'wifiPasswords', count: counts.credentials, href: '/dashboard/passwords' },
    { icon: HeartPulse, tint: 'bg-violet-500/15 text-violet-400', id: 'medicalInfo', count: counts.medical, href: '/dashboard/health' },
  ];

  return (
    <div className="module-with-sidebar">
      <div className="module-main space-y-5">
        <PageHeader
          title={t('family.family')}
          description={t('familyModule.yourFamilyHubEveryoneEverything')}
          action={
            <div className="flex flex-wrap items-center gap-2">
              {canManage && <Button onClick={() => { setEditMember(null); setAddOpen(true); }}><Plus className="h-4 w-4" /> {t('family.addMember')}</Button>}
              <Button variant="secondary" onClick={() => setInviteOpen(true)}><UserPlus className="h-4 w-4" /> {t('family.inviteFamily')}</Button>
            </div>
          }
        />

        {/* Family profile */}
        <div className="rounded-2xl border border-border bg-surface/40 p-5">
          <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-lg font-bold">{famName}</h2>
                {planLevel > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-brand/15 px-2.5 py-0.5 text-xs font-semibold text-brand-text">
                    <Sparkles className="h-3 w-3" /> {planName}
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-sm text-muted">
                {activeMembers.length} {t('family.member')}{activeMembers.length === 1 ? '' : 's'}{location ? ` · ${location}` : ''}
              </p>
            </div>
            {canManage && (
              <button onClick={() => setEditOpen(true)} className="flex items-center gap-1 text-sm font-semibold text-brand-text hover:underline">
                <Edit3 className="h-3.5 w-3.5" /> {t('family.editFamilyProfile')}
              </button>
            )}
          </div>

          {/* Cover */}
          <div className="relative h-44 w-full overflow-hidden rounded-2xl sm:h-56">
            {family?.cover_url ? (
              // Free text, so it may be an outside image or one of this family's
              // own photos; the latter is signed like any other (SEC-001).
              <FamilyMediaImg src={family.cover_url} alt={t('family.coverAlt', { name: famName })} className="h-full w-full object-cover" />
            ) : (
              <div className="grid h-full w-full place-items-center bg-gradient-to-br from-brand/25 via-violet-600/15 to-blue-900/20 text-muted">
                <Users className="h-10 w-10" />
              </div>
            )}
          </div>

          {/* Members */}
          {activeMembers.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted">{t('family.noMembersYetAddYourFirst')}</p>
          ) : (
            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
              {visibleMembers.map((m) => {
                const badge = roleBadge(m.role);
                const age = memberAge(m.birthday, now);
                return (
                  <div key={m.id} className="group relative flex flex-col items-center gap-1.5 rounded-2xl border border-border bg-surface/20 p-4 text-center">
                    {canManage && !isLastManager(m) && (
                      <div className="absolute right-1.5 top-1.5">
                        <button onClick={() => setMenuId(menuId === m.id ? null : m.id)} aria-label={t('itemAction.manage', { name: m.display_name })} className="grid h-6 w-6 place-items-center rounded-lg text-muted opacity-100 sm:opacity-0 transition hover:bg-elevated sm:group-hover:opacity-100 focus-visible:opacity-100 coarse:opacity-100">
                          <MoreHorizontal className="h-4 w-4" />
                        </button>
                        {menuId === m.id && (
                          <>
                            <button className="fixed inset-0 z-10 cursor-default" aria-hidden tabIndex={-1} onClick={() => setMenuId(null)} />
                            <div className="absolute right-0 z-20 mt-1 w-32 overflow-hidden rounded-xl border border-border bg-surface text-left shadow-lg">
                              <button onClick={() => { setMenuId(null); setEditMember(m); setAddOpen(true); }} className="flex w-full items-center gap-2 px-3 py-2 text-sm hover:bg-elevated"><Edit3 className="h-3.5 w-3.5" /> {t('family.edit')}</button>
                              {canOpenBot(m) && <Link href={`/family/bots/${m.id}`} onClick={() => setMenuId(null)} className="flex w-full items-center gap-2 px-3 py-2 text-sm hover:bg-elevated"><Bot className="h-3.5 w-3.5" /> {t('memberBots.menuBot')}</Link>}
                              {canRemoveMember(role, m.role) && <button onClick={() => { setMenuId(null); setRemoveMember(m); }} className="flex w-full items-center gap-2 px-3 py-2 text-sm text-rose-400 hover:bg-elevated"><Trash2 className="h-3.5 w-3.5" /> {t('family.remove')}</button>}
                            </div>
                          </>
                        )}
                      </div>
                    )}
                    <Avatar name={m.display_name} src={m.avatar_url} color={m.color} size={56} />
                    <p className="mt-1 truncate text-sm font-semibold">{m.display_name}</p>
                    <p className="text-xs text-muted">{t(ROLE_LABEL_KEY[m.role])}{age != null ? ` · ${age}` : ''}</p>
                    {m.email && <p className="w-full truncate text-[11px] text-muted">{m.email}</p>}
                    {m.phone && <p className="w-full truncate text-[11px] text-muted">{m.phone}</p>}
                    <span className={cn('mt-1 inline-flex items-center gap-1 text-[11px] font-semibold', badge.cls)}>
                      <badge.icon className="h-3 w-3" /> {t(badge.labelKey)}
                    </span>
                    {/* Where there is no menu (a member's own card, the last
                        manager's), the bot is still one tap away. */}
                    {canOpenBot(m) && !(canManage && !isLastManager(m)) && (
                      <Link href={`/family/bots/${m.id}`} className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-semibold text-brand-text hover:underline">
                        <Bot className="h-3 w-3" /> {t('memberBots.menuBot')}
                      </Link>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          {activeMembers.length > 12 && (
            <button onClick={() => setShowAllMembers((v) => !v)} className="mt-3 w-full text-center text-sm font-semibold text-brand-text hover:underline">
              {showAllMembers ? t('familyModule.showFewer') : t('familyModule.viewAllMembers', { n: activeMembers.length })}
            </button>
          )}
          {canManage && (
            <button onClick={() => { setEditMember(null); setAddOpen(true); }} className="mt-3 flex w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-border py-3 text-sm font-semibold text-muted transition hover:border-brand/50 hover:text-fg">
              <Plus className="h-4 w-4" /> {t('family.addMember')}
            </button>
          )}
        </div>

        {/* Family Calendar + Highlights */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <div className="rounded-2xl border border-border bg-surface/40 p-5">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="font-semibold">{t('family.familyCalendar')}</h2>
              <Link href="/dashboard/calendar" className="text-xs font-semibold text-brand-text hover:underline">{t('family.viewCalendar')}</Link>
            </div>
            {events.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted">{t('family.nothingScheduledYet')}</p>
            ) : (
              <div className="space-y-2.5">
                {events.map((e) => {
                  const who = e.assignee_id ? memberById.get(e.assignee_id) : undefined;
                  return (
                    <Link key={e.id} href="/dashboard/calendar" className="flex items-center gap-3 rounded-xl px-1.5 py-1.5 hover:bg-elevated">
                      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-brand/10 text-brand-text"><CalendarIcon className="h-4 w-4" /></span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold">{e.title}</p>
                        <p className="truncate text-xs text-muted">{fmtRelDay(e.starts_at)}{!e.all_day ? ` · ${fmtTime(e.starts_at)}` : ' · All Day'}</p>
                      </div>
                      {who && <span className="shrink-0 text-xs text-muted">{firstName(who.display_name)}</span>}
                    </Link>
                  );
                })}
              </div>
            )}
            <Link href="/dashboard/calendar" className="mt-3 flex items-center justify-center gap-1 text-sm font-semibold text-brand-text hover:underline">{t('family.viewFullCalendar')}</Link>
          </div>

          <div className="rounded-2xl border border-border bg-surface/40 p-5">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="font-semibold">{t('family.familyHighlights')}</h2>
              <Link href="/dashboard/memories" className="flex items-center gap-0.5 text-xs font-semibold text-brand-text hover:underline">{t('family.viewAll')} <ChevronRight className="h-3.5 w-3.5" /></Link>
            </div>
            {highlights.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted">{t('family.noHighlightsYet')}</p>
            ) : (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {highlights.map((a) => (
                  <Link key={a.id} href="/dashboard/memories" className="group overflow-hidden rounded-xl border border-border bg-surface/40">
                    <div className="h-20 w-full">
                      {a.cover_url ? (
                        <FamilyMediaImg src={a.cover_url} alt={a.name} className="h-full w-full object-cover transition group-hover:scale-[1.03]" />
                      ) : <div className="grid h-full w-full place-items-center bg-elevated text-muted"><Sparkles className="h-5 w-5" /></div>}
                    </div>
                    <div className="p-2">
                      <p className="truncate text-xs font-semibold">{a.name}</p>
                      <p className="truncate text-[10px] text-muted">{fmtDate(a.created_at)}</p>
                    </div>
                  </Link>
                ))}
              </div>
            )}
            <Link href="/dashboard/memories/create" className="mt-3 flex items-center justify-center gap-1 text-sm font-semibold text-brand-text hover:underline"><Plus className="h-3.5 w-3.5" /> {t('family.addMemory')}</Link>
          </div>
        </div>

        {/* Shared Information */}
        <div className="rounded-2xl border border-border bg-surface/40 p-5">
          <h2 className="mb-4 font-semibold">{t('family.sharedInformation')}</h2>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {sharedCards.map((c) => (
              <Link key={c.id} href={c.href} className="flex flex-col gap-2 rounded-2xl border border-border bg-surface/20 p-4 transition hover:bg-elevated">
                <span className={cn('grid h-10 w-10 place-items-center rounded-xl', c.tint)}><c.icon className="h-5 w-5" /></span>
                <div>
                  <p className="text-sm font-semibold">{t(`familyModule.shared.${c.id}.label`)}</p>
                  <p className="text-xs text-muted">{c.count != null ? plural(`familyModule.shared.${c.id}.count`, c.count) : t('family.view')}</p>
                </div>
                <span className="text-xs font-semibold text-brand-text">{t('family.view')}</span>
              </Link>
            ))}
          </div>
        </div>
      </div>

      {/* Right rail */}
      <aside className="module-sidebar flex flex-col gap-5">
        {/* Family Info */}
        <div className="rounded-2xl border border-border bg-surface/40 p-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-semibold">{t('family.familyInfo')}</h2>
            {canManage && <button onClick={() => setEditOpen(true)} className="text-xs font-semibold text-brand-text hover:underline">{t('family.edit')}</button>}
          </div>
          <div className="space-y-3.5">
            <InfoRow icon={Users} tint="bg-brand/10 text-brand-text" label={t('family.familyName')} value={famName} />
            <InfoRow icon={Home} tint="bg-blue-500/10 text-blue-400" label={t('family.address')} value={family?.address ?? 'Not set'} />
            <InfoRow icon={Clock} tint="bg-emerald-500/10 text-emerald-400" label={t('family.timeZone')} value={family?.timezone ?? 'UTC'} />
            <InfoRow icon={CreditCard} tint="bg-orange-500/10 text-orange-400" label={t('family.subscription')}
              value={`${planName} Plan`} sub={sub?.current_period_end ? `Renews ${fmtDate(sub.current_period_end)}` : undefined} />
            <div className="flex items-center gap-3">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-rose-500/10 text-rose-400"><CreditCard className="h-4 w-4" /></span>
              <div className="min-w-0 flex-1">
                <p className="text-xs text-muted">{t('family.familyCode')}</p>
                <p className="truncate text-sm font-semibold">{family?.family_code ?? '—'}</p>
              </div>
              {family?.family_code && (
                <button onClick={copyCode} aria-label={t('family.copyFamilyCode')} className="grid h-8 w-8 place-items-center rounded-lg text-muted hover:bg-elevated hover:text-fg"><Copy className="h-4 w-4" /></button>
              )}
            </div>
          </div>
        </div>

        {/* Upcoming Birthdays */}
        <div className="rounded-2xl border border-border bg-surface/40 p-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-semibold">{t('family.upcomingBirthdays')}</h2>
            <Link href="/dashboard/calendar" className="text-xs font-semibold text-brand-text hover:underline">{t('family.viewAll')}</Link>
          </div>
          {birthdays.length === 0 ? (
            <p className="py-2 text-center text-sm text-muted">{t('family.noBirthdaysOnFile')}</p>
          ) : (
            <div className="space-y-3">
              {birthdays.map(({ m, nb }) => (
                <div key={m.id} className="flex items-center gap-3">
                  <Avatar name={m.display_name} src={m.avatar_url} color={m.color} size={36} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold">{m.display_name}</p>
                    <p className="truncate text-xs text-muted">{t('family.turns')} {nb.turning} {inLabel(nb.inDays)}</p>
                  </div>
                  <span className="shrink-0 text-xs font-semibold text-muted">{format.fmtDate(localDayKey(nb.date), 'MMM d')}</span>
                </div>
              ))}
            </div>
          )}
          <Link href="/dashboard/calendar" className="mt-4 flex items-center justify-center gap-1.5 text-sm font-semibold text-brand-text hover:underline"><Cake className="h-3.5 w-3.5" /> {t('family.addToCalendar')}</Link>
        </div>

        {/* Quick Actions */}
        <div className="rounded-2xl border border-border bg-surface/40 p-5">
          <h2 className="mb-4 font-semibold">{t('family.quickActions')}</h2>
          <div className="space-y-1.5">
            <button onClick={() => setInviteOpen(true)} className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium hover:bg-elevated"><UserPlus className="h-4 w-4 text-muted" /> {t('family.inviteFamilyMember')}</button>
            <QuickLink href="/family/permissions" icon={ShieldCheck} label={t('family.managePermissions')} />
            <QuickLink href="/dashboard/settings" icon={SettingsIcon} label={t('family.familySettings')} />
            <QuickLink href="/family/activity" icon={Activity} label={t('family.viewFamilyActivity')} />
            <QuickLink href="/dashboard/contacts" icon={PhoneIcon} label={t('family.emergencyContacts')} />
          </div>
        </div>
      </aside>

      {addOpen && (
        <MemberModal
          familyId={familyId} createdBy={userId} member={editMember}
          onClose={() => { setAddOpen(false); setEditMember(null); }}
          onSaved={() => { setAddOpen(false); setEditMember(null); void refreshMembers(); }}
        />
      )}
      {editOpen && family && (
        <EditFamilyModal family={family} onClose={() => setEditOpen(false)} onSaved={(f) => { setFamily(f); setEditOpen(false); }} />
      )}
      {inviteOpen && (
        <InviteModal onClose={() => setInviteOpen(false)} />
      )}
      <Modal open={!!removeMember} title={t('family.removeMember')} onClose={() => setRemoveMember(null)}>
        <div className="space-y-4">
          <p className="text-sm text-muted">{t('family.remove')} <span className="font-semibold text-fg">{removeMember?.display_name}</span> {t('family.fromTheFamilyTheyCanBe')}</p>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setRemoveMember(null)}>{t('family.cancel')}</Button>
            <Button variant="danger" onClick={async () => {
              if (!removeMember) return;
              // Only a parent may remove a parent (see canRemoveMember).
              if (!canRemoveMember(role, removeMember.role)) { setRemoveMember(null); toastError(t('errors.thatChangeWasNotSaved')); return; }
              // `family_members` is manager-gated (fm_update, 0211), and RLS FILTERS
              // an UPDATE rather than refusing it — so a member a non-manager tried
              // to remove was reported as removed and stayed in the family. The
              // server action reports that as not saved, and also switches off a
              // removed child's PIN login and forgets their location (the live
              // position and the coordinates on their history), both of which
              // only the service role can do.
              const res = await removeFamilyMemberAction({ memberId: removeMember.id }).catch(() => null);
              setRemoveMember(null);
              if (!res) { toastError(t('errors.thatChangeWasNotSaved')); return; }
              if (!res.ok) { toastError(res.error); return; }
              if (res.loginRevocation === 'failed') toastError(t('familyModule.removedButLoginStillActive'));
              // The removal stands, but their last position could not be
              // cleared and may still be on the family map — nothing
              // scheduled clears it (the retention sweep that would is held):
              // said, like the login that stayed live.
              else if (!res.locationForgotten) toastError(t('familyModule.removedButLocationStillVisible'));
              // And a pending invite to them that could not be revoked would
              // let them straight back in.
              else if (!res.invitesRevoked) toastError(t('familyModule.removedButInviteStillOpen'));
              // Their bot could not be confirmed paused and retired, so it may
              // still be running for someone who has left.
              else if (!res.botRetired) toastError(t('familyModule.removedButBotStillActive'));
              else success(t('familyModule.memberRemoved'));
              void refreshMembers();
            }}>{t('family.remove')}</Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

function prettyPlan(plan: string): string {
  const p = plan.toLowerCase();
  if (p.includes('plus')) return 'Family+';
  if (p.includes('basic') || p.includes('family')) return 'Family Basic';
  if (p === 'free') return 'Free';
  return plan.charAt(0).toUpperCase() + plan.slice(1);
}

function InfoRow({ icon: Icon, tint, label, value, sub }: { icon: typeof Users; tint: string; label: string; value: string; sub?: string }) {
  return (
    <div className="flex items-center gap-3">
      <span className={cn('grid h-9 w-9 shrink-0 place-items-center rounded-xl', tint)}><Icon className="h-4 w-4" /></span>
      <div className="min-w-0">
        <p className="text-xs text-muted">{label}</p>
        <p className="truncate text-sm font-semibold">{value}</p>
        {sub && <p className="truncate text-[11px] text-muted">{sub}</p>}
      </div>
    </div>
  );
}

function QuickLink({ href, icon: Icon, label }: { href: string; icon: typeof Users; label: string }) {
  return (
    <Link href={href} className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium hover:bg-elevated">
      <Icon className="h-4 w-4 text-muted" /> {label}
    </Link>
  );
}

// ── Add / Edit member modal ─────────────────────────────────────────────────
function MemberModal({ familyId, createdBy, member, onClose, onSaved }: {
  familyId: string; createdBy: string; member: Member | null; onClose: () => void; onSaved: () => void;
}) {
  const t = useTranslations();
  const { role: actorRole } = useApp();
  const router = useRouter();
  // A member who signs in with a kid PIN is never offered parent or adult (the
  // held 0512 refuses it): the PIN login is removed in Kid Logins first.
  const [hasKidLogin, setHasKidLogin] = useState(false);
  useEffect(() => {
    if (!member) return;
    let live = true;
    // Unread, the editor offers what it would without a kid login; the
    // database still refuses the promotion (0512) and says why.
    void settle(createClient().from('child_logins').select('id').eq('member_id', member.id).eq('family_id', familyId).limit(1))
      .then(({ data }) => { if (live) setHasKidLogin((data ?? []).length > 0); });
    return () => { live = false; };
  }, [member, familyId]);
  // An adult may not grant `parent` or change a parent's role (F: adult -> parent self-promotion).
  const assignable = assignableMemberRoles(actorRole, member?.role ?? null);
  const roleOptions = hasKidLogin ? rolesForAKidLogin(assignable, member?.role ?? null) : assignable;
  const { success, error: toastError } = useToast();
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState(member?.display_name ?? '');
  const [mrole, setMrole] = useState<MemberRole>(member?.role ?? 'child');
  const [birthday, setBirthday] = useState(member?.birthday ?? '');
  const [email, setEmail] = useState(member?.email ?? '');
  const [phone, setPhone] = useState(member?.phone ?? '');

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    if (!roleOptions.includes(mrole)) { toastError(t('errors.thatChangeWasNotSaved')); return; }
    setSaving(true);
    const payload = {
      display_name: name.trim(), role: mrole,
      birthday: birthday || null, email: email.trim() || null, phone: phone.trim() || null,
    };
    if (member) {
      // An edit goes through the server action Settings uses too: it refuses
      // a member another manager removed (this list may be stale), writes only
      // the columns that changed while the row is still the one opened here,
      // and decides the roles a kid login may hold itself.
      const res = await updateFamilyMemberAction({ memberId: member.id, expectedUpdatedAt: member.updated_at ?? null, changes: payload })
        .catch(() => null);
      setSaving(false);
      if (!res) { toastError(t('errors.thatChangeWasNotSaved')); return; }
      if (!res.ok) { toastError(res.error); return; }
      // The role change stands, but an invite they sent at a role they may no
      // longer give could not be revoked: said, as a removal says it.
      if (res.invitesRevoked === false) toastError(t('familyModule.roleChangedButInviteStillOpen'));
      else success(t('familyModule.memberUpdated'));
      onSaved();
      return;
    }
    // An add goes through the server action too: it inserts through this
    // manager's own session (fm_insert stays the boundary), offers only the
    // roles this manager may give, picks the member's colour, and makes sure
    // the new member has their own bot before this screen moves on to it.
    const res = await addFamilyMemberAction(payload).catch(() => null);
    setSaving(false);
    if (!res) { toastError(t('errors.thatChangeWasNotSaved')); return; }
    if (!res.ok) { toastError(res.error); return; }
    success(t('familyModule.memberAdded'));
    onSaved();
    // Everyone added here starts without a login, so nobody else will set
    // their bot up: the parent goes straight on to it. A bot that could not be
    // made just now (botReady false) is made when its page reads it
    // (readMemberBot), so the setup opens either way. For an adult the page
    // says the bot is theirs to set up when they sign in, and moves on.
    router.push(`/family/bots/${res.memberId}?setup=1&next=/dashboard/family`);
  }

  return (
    <Modal open title={member ? t('dialogTitle.editMember') : t('dialogTitle.addMember')} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <Field label={t('family.name')} required>{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} placeholder={t('family.eGEllaParker')} required />}</Field>
        <Field label={t('family.role')} hint={hasKidLogin ? t('familyModule.aKidLoginCannotBeAManager', { name: member?.display_name ?? '' }) : undefined}>{(id) => (
          <Select id={id} value={mrole} onChange={(e) => setMrole(e.target.value as MemberRole)}>
            {roleOptions.map((r) => <option key={r} value={r}>{t(ROLE_LABEL_KEY[r])}</option>)}
          </Select>
        )}</Field>
        <Field label={t('family.birthday')}>{(id) => <Input id={id} type="date" value={birthday} onChange={(e) => setBirthday(e.target.value)} />}</Field>
        <Field label={t('family.email')}>{(id) => <Input id={id} type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" />}</Field>
        <Field label={t('family.phone')}>{(id) => <Input id={id} value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="(555) 555-1234" />}</Field>
        <Button type="submit" className="w-full" loading={saving} disabled={saving || !name.trim()}>{member ? 'Save Changes' : 'Add Member'}</Button>
      </form>
    </Modal>
  );
}

// ── Edit family profile modal ───────────────────────────────────────────────
function EditFamilyModal({ family, onClose, onSaved }: { family: Family; onClose: () => void; onSaved: (f: Family) => void }) {
  const t = useTranslations();
  const { success, error: toastError } = useToast();
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState(family.name);
  const [address, setAddress] = useState(family.address ?? '');
  const [timezone, setTimezone] = useState(family.timezone ?? 'UTC');
  const [coverUrl, setCoverUrl] = useState(family.cover_url ?? '');

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    // This field is FREE TEXT, and what it writes is the zone every wall-clock
    // answer this family gets is computed from. `Intl` throws on an unknown
    // zone and every call site catches and degrades to UTC by design — so
    // "CST", "Central" or a typo like "Amercia/Chicago" saved silently and left
    // the family on Greenwich time: routines on the wrong local day, "today"
    // wrong, the medication reminder's day bounds wrong. The form said
    // "Family profile updated" either way.
    const tz = timezone.trim() || 'UTC';
    if (!isValidTimezone(tz)) {
      toastError(t('familyModule.unknownTimeZone'));
      return;
    }
    setSaving(true);
    const sb = createClient();
    const { data, error: err } = await sb.from('families')
      .update({ name: name.trim(), address: address.trim() || null, timezone: tz, cover_url: coverUrl.trim() || null })
      .eq('id', family.id).select('*').maybeSingle();
    setSaving(false);
    if (err || !data) { toastError(err ? describeDbError(err) : 'Could not save'); return; }
    success(t('familyModule.familyProfileUpdated'));
    onSaved(data as Family);
  }

  return (
    <Modal open title={t('family.editFamilyProfile')} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <Field label={t('family.familyName')} required>{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} required />}</Field>
        <Field label={t('family.address')}>{(id) => <Input id={id} value={address} onChange={(e) => setAddress(e.target.value)} placeholder={t('family.123FamilyWayAustinTx78701')} />}</Field>
        <Field label={t('family.timeZone')}>{(id) => <Input id={id} value={timezone} onChange={(e) => setTimezone(e.target.value)} placeholder="America/Chicago" />}</Field>
        <Field label={t('family.coverPhotoUrl')} hint={t('familyModule.pasteAnImageUrlFor')}>{(id) => <Input id={id} value={coverUrl} onChange={(e) => setCoverUrl(e.target.value)} placeholder="https://…" />}</Field>
        <Button type="submit" className="w-full" loading={saving} disabled={saving || !name.trim()}>{t('family.saveChanges')}</Button>
      </form>
    </Modal>
  );
}

// ── Invite modal ────────────────────────────────────────────────────────────
//
// This modal used to LEAD with the family code — the copy button, the big
// monospace string, and the line "Share your family code so a new member can
// join". Nothing in the product redeems a family code. There is no route, server
// action or RPC that reads `families.family_code` as an input: every reference to
// it is a write, a display, or the migration that creates it. The only working
// join path is /join?token=… -> rpc('accept_invite', p_token), which matches
// `invites.token`, a per-invite value with no relationship to the family code.
// Someone receiving the code has nowhere to type it, and /join without a token
// answers "This invite link is missing its token".
//
// (`marketplace_circles.join_code` DOES have a redemption path — 0176 matches on
//  `join_code = upper(trim(p_code))`. The same thing was built for circles and
//  never for families, which is how this got missed.)
//
// So the modal now offers only the path that works. The code itself is still
// shown on the Family screen under "Family Code", where it reads as the
// identifier it is rather than as an invitation someone can act on.
function InviteModal({ onClose }: { onClose: () => void }) {
  const t = useTranslations();
  return (
    <Modal open title={t('family.inviteFamily')} onClose={onClose}>
      <div className="space-y-4">
        <p className="text-sm text-muted">{t('onboardingWizard.inviteByEmail')}</p>
        <Link href="/family/members" className="btn-cta inline-flex w-full items-center justify-center" onClick={onClose}>{t('family.manageMembersInvites')}</Link>
      </div>
    </Modal>
  );
}
