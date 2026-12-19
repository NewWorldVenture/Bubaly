'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Plus, Plane, Sparkles, MapPin, CalendarDays, Users, Gauge } from 'lucide-react';
import { useApp } from '@/components/app/app-context';
import { useRealtimeQuery } from '@/lib/hooks/use-realtime-query';
import { createClient } from '@/lib/supabase/client';
import { describeDbError } from '@/lib/supabase/errors';
import { useToast } from '@/components/ui/toast';
import { Modal } from '@/components/ui/modal';
import { Input, Textarea, Field, Select } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { ButtonLink } from '@/components/ui/button-link';
import { LoadingBlock, EmptyState, ErrorState } from '@/components/ui/states';
import { useFormat, useFamilyCalendarToday, useFamilyClock } from '@/components/i18n/use-format';
import { VACATION_KINDS, VACATION_STATUSES, lookup } from '@/lib/vacations/meta';
import { countdownLabel, daysUntil, isActive, isOver } from '@/lib/vacations/dates';
import { canonicalDefaultTimezone, canonicalTimezone } from '@/lib/time/zoned';
import type { Tables } from '@/lib/database.types';
import { useTranslations } from '@/components/i18n/locale-provider';

type Vacation = Tables<'vacations'>;
type Member = Tables<'vacation_members'>;
type Score = Tables<'vacation_travel_scores'>;

/**
 * Completed, cancelled, or past its last day. Nothing in the app moves a trip
 * past 'planning', so by status alone last July's trip sorted first and was
 * the "Next trip" at the top of the page, "113 days ago".
 */
const isFinished = (v: Vacation, today: Date) =>
  v.status === 'cancelled' || v.status === 'completed' || isOver(v.start_date, v.end_date, today);

const blank = () => ({ title: '', kind: 'domestic', destination: '', start_date: '', end_date: '', budget: '', description: '', is_international: false, timezone: '' });

export function VacationsList({ openCreate = false }: { openCreate?: boolean }) {
  // Date-only helpers read local calendar fields: give them the FAMILY's day (TIME-003).
  const familyToday = useFamilyCalendarToday();
  const { fmtDate } = useFormat();
  const tr = useTranslations();
  const { familyId, userId } = useApp();
  const router = useRouter();
  const { success, error: toastError } = useToast();
  // The trip's clock is the DESTINATION's (itinerary times and imported
  // bookings are read in it); the family zone is the default for a trip close
  // to home. A trip created with none left the confirmation import refusing.
  const clock = useFamilyClock();

  // The vacations list is the primary source-of-truth read: a genuine failure
  // must surface + be retryable, not render as the "No trips yet" empty state
  // (which would tell a family their planned trips vanished). Missing-table/
  // offline are still degraded to an empty list by the hook.
  const { data: trips, loading, error, refresh } = useRealtimeQuery<Vacation>({
    table: 'vacations', familyId, deps: [familyId],
    fetcher: (sb) => sb.from('vacations').select('*').eq('family_id', familyId),
  });
  const { data: vmembers, error: vmembersError, refresh: refreshMembers } = useRealtimeQuery<Member>({
    table: 'vacation_members', familyId, deps: [familyId],
    fetcher: (sb) => sb.from('vacation_members').select('*').eq('family_id', familyId),
  });
  const { data: scores, error: scoresError, refresh: refreshScores } = useRealtimeQuery<Score>({
    table: 'vacation_travel_scores', familyId, deps: [familyId],
    fetcher: (sb) => sb.from('vacation_travel_scores').select('*').eq('family_id', familyId),
  });

  const memberCount = useMemo(() => {
    const m = new Map<string, number>();
    for (const v of vmembers) m.set(v.vacation_id, (m.get(v.vacation_id) ?? 0) + 1);
    return m;
  }, [vmembers]);
  const latestScore = useMemo(() => {
    const m = new Map<string, number>();
    for (const s of [...scores].sort((a, b) => (a.computed_at < b.computed_at ? -1 : 1))) m.set(s.vacation_id, s.score);
    return m;
  }, [scores]);

  const sorted = useMemo(() => {
    const rank = (v: Vacation) => (isFinished(v, familyToday) ? 1 : 0);
    return [...trips].sort((a, b) => {
      if (rank(a) !== rank(b)) return rank(a) - rank(b);
      const da = daysUntil(a.start_date, familyToday) ?? 99999, db = daysUntil(b.start_date, familyToday) ?? 99999;
      return da - db;
    });
  }, [trips, familyToday]);

  const upcoming = sorted.filter((t) => !isFinished(t, familyToday));
  const current = upcoming.find((t) => isActive(t.start_date, t.end_date, familyToday)) ?? upcoming[0];

  const [saving, setSaving] = useState(false);

  const [form, setForm] = useState<ReturnType<typeof blank> | null>(null);
  // /dashboard/vacations/new opens "New trip" on arrival. Opened in the first
  // render, the dialog was a portal the client drew during hydration where the
  // server (no document) had drawn nothing: React #418 on every visit (page
  // audit, signed-in sweep). Opened after mount, the server and the client's
  // first render agree.
  useEffect(() => { if (openCreate) setForm(blank()); }, [openCreate]);

  async function create(e: React.FormEvent) {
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
      if (!form?.title.trim()) return toastError(tr('vacationsList.giveYourTripAName'));
      // Stored by the one rule the trip editor and the service apply: an IANA
      // name in its proper spelling. What Intl merely tolerates ('asia/tokyo',
      // 'JST', '+09:00') was stored as typed and then refused by every
      // confirmation import. A blank field takes the family's own zone.
      const typed = form.timezone.trim();
      const timezone = typed ? canonicalTimezone(typed) : canonicalDefaultTimezone(clock.timeZone);
      if (typed && !timezone) return toastError(tr('vacationsList.unknownTimeZone'));
      // Both are YYYY-MM-DD, so they compare as text. Stored backwards, a trip
      // months away was "over" at once (its last day is its end date), never
      // the next trip, and had no days to plan.
      if (form.start_date && form.end_date && form.end_date < form.start_date) return toastError(tr('tripsModule.endDateBeforeStart'));
      const { data, error } = await createClient().from('vacations').insert({
        family_id: familyId, created_by: userId,
        title: form.title.trim(),
        kind: form.kind as Vacation['kind'],
        destination: form.destination.trim() || null,
        start_date: form.start_date || null,
        end_date: form.end_date || null,
        budget_cents: form.budget ? Math.round(parseFloat(form.budget) * 100) : null,
        description: form.description.trim() || null,
        is_international: form.is_international,
        timezone,
      }).select('id').single();
      if (error) return toastError(describeDbError(error));
      success(tr('vacationsList.tripCreated'));
      setForm(null);
      router.push(`/dashboard/vacations/${data.id}/overview`);
    } finally {
      setSaving(false);
    }
  }

  // vmembers is who is on each trip and scores is the readiness ring: a card
  // that renders without them is a trip with no travellers and no readiness.
  const readError = error || vmembersError || scoresError;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold"><Plane className="h-6 w-6 text-brand-text" /> {tr('vacationsList.vacationPlanner')}</h1>
          <p className="text-sm text-muted">{tr('vacationsList.planCoordinateAndPackForEvery')}</p>
        </div>
        <div className="flex gap-2">
          <ButtonLink href="/dashboard/vacations/calendar" variant="secondary" size="sm"><CalendarDays className="h-4 w-4" /> {tr('vacationsList.calendar')}</ButtonLink>
          <Button size="sm" onClick={() => setForm(blank())}><Plus className="h-4 w-4" /> {tr('vacationsList.newTrip')}</Button>
        </div>
      </div>

      {current && (
        <Link href={`/dashboard/vacations/${current.id}/overview`} className="block">
          <div className="rounded-2xl border border-brand/30 bg-gradient-to-br from-brand/10 to-transparent p-5 transition hover:border-brand/50">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs font-medium uppercase tracking-wide text-brand-text">{isActive(current.start_date, current.end_date, familyToday) ? 'Current trip' : 'Next trip'}</p>
                <h2 className="mt-1 flex items-center gap-2 text-xl font-bold">{lookup(VACATION_KINDS, current.kind).emoji} {current.title}</h2>
                <p className="mt-0.5 flex items-center gap-3 text-sm text-muted">
                  {current.destination && <span className="flex items-center gap-1"><MapPin className="h-3.5 w-3.5" /> {current.destination}</span>}
                  <span className="flex items-center gap-1"><CalendarDays className="h-3.5 w-3.5" /> {countdownLabel(tr, current.start_date, familyToday)}</span>
                </p>
              </div>
              <ReadinessRing score={latestScore.get(current.id) ?? null} />
            </div>
          </div>
        </Link>
      )}

      {loading ? <LoadingBlock /> : readError ? (
        <ErrorState message={tr('vacationsList.couldNotLoadYourTrips')} onRetry={() => { void refresh(); void refreshMembers(); void refreshScores(); }} />
      ) : sorted.length === 0 ? (
        <EmptyState icon={Plane} title={tr('vacationsList.noTripsYet')} description="Create your first vacation — or let the AI builder plan one for you." />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {sorted.map((t) => {
            const st = VACATION_STATUSES.find((s) => s.value === t.status) ?? VACATION_STATUSES[0];
            return (
              <Link key={t.id} href={`/dashboard/vacations/${t.id}/overview`} className="group block rounded-2xl border border-border bg-surface/40 p-4 transition hover:border-brand/40">
                <div className="flex items-start justify-between gap-2">
                  <span className="text-2xl">{lookup(VACATION_KINDS, t.kind).emoji}</span>
                  <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${(VACATION_STATUSES.find((s) => s.value === t.status))?.tone}`}>{tr(`tripStatus.${st.value}`)}</span>
                </div>
                <h3 className="mt-2 truncate font-semibold group-hover:text-brand-text">{t.title}</h3>
                <p className="mt-0.5 truncate text-sm text-muted">{t.destination || lookup(VACATION_KINDS, t.kind).label}</p>
                <div className="mt-3 flex items-center justify-between text-xs text-muted">
                  <span className="flex items-center gap-1"><CalendarDays className="h-3.5 w-3.5" /> {t.start_date ? fmtDate(t.start_date) : 'No dates'}</span>
                  <span className="flex items-center gap-1"><Users className="h-3.5 w-3.5" /> {memberCount.get(t.id) ?? 0}</span>
                </div>
                <div className="mt-2 flex items-center gap-2">
                  <Gauge className="h-3.5 w-3.5 text-muted" />
                  <span className="text-xs text-muted">Readiness {latestScore.get(t.id) ?? '—'}{latestScore.has(t.id) ? '%' : ''}</span>
                  <span className="ml-auto text-xs font-medium text-brand-text">{countdownLabel(tr, t.start_date, familyToday)}</span>
                </div>
              </Link>
            );
          })}
        </div>
      )}

      {form && (
        <Modal open onClose={() => setForm(null)} title={tr('vacationsList.newTrip')}>
          <form onSubmit={create} className="space-y-3">
            <Field label={tr('vacationsList.tripName')} required>{(id) => <Input id={id} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder={tr('vacationsList.summerAtDisneyWorld')} required />}</Field>
            <div className="grid grid-cols-2 gap-3">
              {/* A trip of the International type IS international — the trip
                  service's rule. Picking it ticks the box below, so the trip is
                  not saved as domestic: no passport check, a domestic packing list. */}
              <Field label={tr('vacationsList.type')}>{(id) => <Select id={id} value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value, is_international: form.is_international || e.target.value === 'international' })}>{VACATION_KINDS.map((k) => <option key={k.value} value={k.value}>{k.emoji} {k.label}</option>)}</Select>}</Field>
              <Field label={tr('vacationsList.destination')}>{(id) => <Input id={id} value={form.destination} onChange={(e) => setForm({ ...form, destination: e.target.value })} placeholder={tr('vacationsList.orlandoFl')} />}</Field>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label={tr('vacationsList.startDate')}>{(id) => <Input id={id} type="date" value={form.start_date} onChange={(e) => setForm({ ...form, start_date: e.target.value })} />}</Field>
              <Field label={tr('vacationsList.endDate')}>{(id) => <Input id={id} type="date" value={form.end_date} onChange={(e) => setForm({ ...form, end_date: e.target.value })} />}</Field>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label={tr('vacationsList.budget')}>{(id) => <Input id={id} type="number" inputMode="decimal" step="0.01" value={form.budget} onChange={(e) => setForm({ ...form, budget: e.target.value })} placeholder="5000" />}</Field>
              <label className="mt-7 flex items-center gap-2 text-sm">
                {/* Ticked and locked while the Type is International: see the Type list. */}
                <input type="checkbox" checked={form.is_international} disabled={form.kind === 'international'} onChange={(e) => setForm({ ...form, is_international: e.target.checked })} className="h-4 w-4 rounded border-border" /> {tr('vacationsList.international')}
              </label>
            </div>
            <Field label={tr('vacationsList.destinationTimeZone')}>{(id) => <Input id={id} value={form.timezone} onChange={(e) => setForm({ ...form, timezone: e.target.value })} placeholder={clock.timeZone} />}</Field>
            <Field label={tr('vacationsList.notes')}>{(id) => <Textarea id={id} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} rows={2} />}</Field>
            <div className="rounded-xl border border-border bg-elevated/40 p-3 text-xs text-muted">
              <Sparkles className="mr-1 inline h-3.5 w-3.5 text-brand-text" /> {tr('vacationsList.tipAfterCreatingOpenTheAi')}
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="ghost" onClick={() => setForm(null)}>{tr('vacationsList.cancel')}</Button>
              <Button type="submit" loading={saving}>{tr('vacationsList.createTrip')}</Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}

export function ReadinessRing({ score }: { score: number | null }) {
  const pct = score ?? 0;
  const tone = pct >= 90 ? 'text-emerald-400' : pct >= 65 ? 'text-brand-text' : pct >= 30 ? 'text-amber-400' : 'text-rose-400';
  return (
    <div className="relative grid h-16 w-16 place-items-center">
      <svg className="h-16 w-16 -rotate-90" viewBox="0 0 36 36">
        <circle cx="18" cy="18" r="15.9" fill="none" stroke="currentColor" strokeWidth="3" className="text-elevated" />
        <circle cx="18" cy="18" r="15.9" fill="none" stroke="currentColor" strokeWidth="3" strokeDasharray={`${pct}, 100`} strokeLinecap="round" className={tone} />
      </svg>
      <span className="absolute text-sm font-bold">{score ?? '—'}</span>
    </div>
  );
}
