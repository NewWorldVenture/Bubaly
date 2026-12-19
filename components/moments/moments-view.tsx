'use client';

// "Moments" — the anticipatory surface. Instead of asking the family to open
// Calendar → Weather → Grocery → Reminders before each upcoming event, this reads
// the next events and assembles a coordinated, one-tap prep bundle per moment
// (leave-by, packing, snacks, weather, budget, photos), remembering what's done.

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Sparkles, Clock, CloudSun, Backpack, ShoppingCart, PiggyBank, Stethoscope,
  Camera, Bell, ChevronRight, CalendarClock, Check, PartyPopper, Trophy, Plane,
  GraduationCap, Trees, CalendarDays, Plus, AlertTriangle,
} from 'lucide-react';
import { useApp } from '@/components/app/app-context';
import { useRealtimeQuery } from '@/lib/hooks/use-realtime-query';
import { weatherAdvisory, dayKey } from '@/lib/moments/weather';
import { useDefaultForecast } from '@/components/moments/use-default-forecast';
import { useToast } from '@/components/ui/toast';
import { PageHeader } from '@/components/app/page-header';
import { SkeletonList, EmptyState, ErrorState } from '@/components/ui/states';
import { cn } from '@/lib/utils/cn';
import type { Tables } from '@/lib/database.types';
import {
  buildMomentPrep, type PrepDomain, type PrepItem, type MomentCategory, type MomentDeparture, type MomentEvent,
} from '@/lib/moments/prep';
import { upcomingBirthdayEvents } from '@/lib/moments/birthdays';
import { findOverlaps } from '@/lib/moments/conflicts';
import { reminderTimeFor } from '@/lib/moments/reminders';
import { groupMoments, type MomentBucket } from '@/lib/moments/grouping';
import { summarizeMoments } from '@/lib/moments/summary';
import {
  setMomentPrepDoneAction, createMomentReminderAction, addMomentGroceryAction,
  removeMomentGroceryAction,
} from '@/app/(app)/dashboard/moment-actions';
import { useLocale, useTranslations } from '@/components/i18n/locale-provider';
import { useMomentWhen } from '@/components/moments/use-moment-when';
import { useFamilyCalendarToday, useFamilyClock } from '@/components/i18n/use-format';

type Event = Tables<'calendar_events'>;

const DOMAIN_ICON: Record<PrepDomain, typeof Clock> = {
  time: Clock, weather: CloudSun, packing: Backpack, shopping: ShoppingCart,
  budget: PiggyBank, health: Stethoscope, photo: Camera, calendar: CalendarDays,
};
const CAT_ICON: Record<MomentCategory, typeof Clock> = {
  sports: Trophy, celebration: PartyPopper, trip: Plane, appointment: Stethoscope,
  school: GraduationCap, outdoors: Trees, general: CalendarClock,
};
const CAT_LABEL: Record<MomentCategory, string> = {
  sports: 'Game day', celebration: 'Celebration', trip: 'Trip', appointment: 'Appointment',
  school: 'School', outdoors: 'Outdoors', general: 'Coming up',
};

export function MomentsView({ departures, departuresFailed = false, savedTicks, prepFailed = false }: {
  /**
   * M8: composed leave-by per event id, from the family's saved departure
   * plans (lib/schedule/intelligence via the page). Replaces the per-category
   * buffer for those events; the rest keep the buffer.
   */
  departures?: Record<string, MomentDeparture> | null;
  /** The page could not read the saved plans — say so, with a retry, rather than show buffers as the whole truth. */
  departuresFailed?: boolean;
  /**
   * The member's saved prep ticks per event id, read on the server
   * (loadMomentPrep). Not called `prep`: each moment's built bundle below is.
   */
  savedTicks?: Record<string, string[]> | null;
  /**
   * The prep read failed. Unticked is then a GUESS, not an answer: showing it as
   * `0/N` and "N need prep" tells the family to redo prep they already did, and
   * a tap cannot even know whether it is ticking or unticking the step. So say
   * it, and write nothing until the read succeeds.
   */
  prepFailed?: boolean;
} = {}) {
  const t = useTranslations();
  // The date follows the reader and the words come from the catalogue.
  const locale = useLocale();
  // The family's clock and Today/Tomorrow (TIME-003).
  const clock = useFamilyClock();
  // The family's calendar day, for which birthdays fall inside the next 30 days
  // (TIME-003): memoized on the family's day key, so any render after the family's
  // midnight selects for the new day. Nothing here schedules that render: an idle
  // screen keeps yesterday's selection until something else re-renders it.
  const familyToday = useFamilyCalendarToday();
  const momentWhen = useMomentWhen();
  const router = useRouter();
  const { familyId, members } = useApp();
  const { success, error: toastError } = useToast();

  const nowISO = useMemo(() => new Date().toISOString(), []);
  const { data: rows, loading, error: readError, refresh } = useRealtimeQuery<Event>({
    table: 'calendar_events', familyId, deps: [familyId],
    fetcher: (sb) => sb.from('calendar_events').select('*')
      .eq('family_id', familyId).gte('starts_at', nowISO)
      .order('starts_at', { ascending: true }).limit(8),
  });

  // What this session has tapped, LAYERED OVER the server's answer rather than
  // copied from it once: `router.refresh()` (the retry below, and any other
  // refresh) re-renders this component with new `savedTicks` while keeping its
  // state, so a state snapshot taken at mount would keep showing 0/N after a
  // retry that actually succeeded. `savedTicks` can still be OLDER than the
  // database — a back/forward navigation re-mounts this page from Next's router
  // cache without refetching — which is why a tap saves only the one step it
  // names (setMomentPrepDoneAction merges it server-side) and never this list.
  const [taps, setTaps] = useState<Record<string, string[]>>({});
  const done = useMemo(() => ({ ...(savedTicks ?? {}), ...taps }), [savedTicks, taps]);
  // The ticks as they stand NOW, for the handlers. A handler is a closure over
  // the render it was tapped in, and "Add" / "Remind" tick their step only
  // after an await, and the toast's Undo later still: read from that render,
  // `done` and `taps` are stale, so the follow-up tick wrote the old list over
  // a step ticked in the meantime, and Undo saw its step as never ticked and
  // left it ticked. So the handlers read this, and change one step at a time.
  const latest = useRef(done);
  useEffect(() => { latest.current = done; }, [done]);
  const isDone = (eventId: string, itemId: string) => (latest.current[eventId] ?? []).includes(itemId);
  const [pending, setPending] = useState<Set<string>>(new Set()); // `${eventId}:${itemId}` in flight
  // Real forecast for the family's default location — so weather-sensitive moments
  // say exactly what to pack ("Rain likely 70% — umbrellas") instead of a generic
  // "check the forecast". Shared with the Home banner via the same hook.
  const wxByDate = useDefaultForecast(familyId);

  // Real calendar events + synthetic upcoming-birthday moments, merged by time.
  // Birthdays live on family_members (not the calendar), so this is the only place
  // they become anticipated moments — and they reuse the same celebration prep.
  const moments = useMemo(() => {
    const evs: MomentEvent[] = (rows ?? []).map((e) => ({
      id: e.id, title: e.title, category: e.category, location: e.location,
      starts_at: e.starts_at, all_day: e.all_day, description: e.description,
    }));
    const all = [...evs, ...upcomingBirthdayEvents(members, familyToday, 30)]
      .sort((a, b) => a.starts_at.localeCompare(b.starts_at));
    return all.map((e) => ({ event: e, prep: buildMomentPrep(e, { departure: departures?.[e.id] ?? null }) }))
      .filter((m) => m.prep.items.length > 0);
  }, [rows, members, departures, familyToday]);

  // Real double-bookings among the upcoming timed events (before they surprise you).
  const clashes = useMemo(() => findOverlaps(rows ?? []), [rows]);
  // The timeline headers, in the reader's language. A moment is filed under the
  // FAMILY's day (the zone the card's own "Today / Tomorrow" label uses), so a
  // header and the card beneath it cannot disagree.
  const bucketLabel: Record<MomentBucket, string> = {
    today: t('calendar.today'),
    tomorrow: t('quickCapture.tomorrow'),
    'this-week': t('care.thisWeek'),
    later: t('registerSw.later'),
  };
  // One-glance tally for the summary strip.
  const summary = useMemo(() => summarizeMoments(moments, done, clashes), [moments, done, clashes]);

  /** Show ONE step of one event as done or not, leaving every other tick as it is now. */
  function showStep(eventId: string, itemId: string, on: boolean) {
    const apply = (list: string[]) => (on ? (list.includes(itemId) ? list : [...list, itemId]) : list.filter((i) => i !== itemId));
    latest.current = { ...latest.current, [eventId]: apply(latest.current[eventId] ?? []) };
    setTaps((cur) => ({ ...cur, [eventId]: apply(cur[eventId] ?? savedTicks?.[eventId] ?? []) }));
  }

  /** Save ONE step; if the save fails, put back that step alone. */
  async function setStep(eventId: string, itemId: string, nowDone: boolean) {
    showStep(eventId, itemId, nowDone);
    const res = await setMomentPrepDoneAction({ eventId, stepId: itemId, done: nowDone });
    if (!res.ok) { showStep(eventId, itemId, !nowDone); toastError(res.error ?? 'Could not save'); }
  }

  async function toggle(eventId: string, itemId: string) {
    // `done` is empty because the read failed, not because nothing is ticked, so
    // "is this step done?" — and with it which way this tap goes — is unknown.
    if (prepFailed) return toastError(t('momentsView.couldNotLoadYourPrepSteps'));
    await setStep(eventId, itemId, !isDone(eventId, itemId));
  }

  async function addToList(event: MomentEvent, item: PrepItem) {
    const key = `${event.id}:${item.id}`;
    if (pending.has(key) || !item.groceryItems?.length) return;
    setPending((p) => new Set(p).add(key));
    const res = await addMomentGroceryAction({ familyId, items: item.groceryItems });
    setPending((p) => { const n = new Set(p); n.delete(key); return n; });
    if (!res.ok) return toastError(res.error ?? 'Could not add to list');
    if (res.added && res.ids?.length) {
      const ids = res.ids;
      success(t('moments.addedToGroceryList', { count: res.added }), {
        label: 'Undo',
        onClick: () => {
          void removeMomentGroceryAction({ ids }).then((r) => {
            if (!r.ok) toastError(r.error ?? 'Could not undo');
            else if (!prepFailed && isDone(event.id, item.id)) void setStep(event.id, item.id, false);
          }).catch((error: unknown) => {
            // As in routines: a rejection used to leave "Undo" looking done — a
            // silent no-op over items still on the list. Audit C1-S9-74.
            console.error('[moments] undo failed', error);
            toastError(t('actions.couldNotUndoThatGroceryAdd'));
          });
        },
      });
    } else {
      success(t('momentsView.alreadyOnYourList'));
    }
    // The items really were added; the tick is the part we must not guess at.
    if (!prepFailed && !isDone(event.id, item.id)) void setStep(event.id, item.id, true);
  }

  async function remind(event: MomentEvent, item: PrepItem, leaveByISO: string | null) {
    const key = `${event.id}:${item.id}`;
    if (pending.has(key)) return;
    setPending((p) => new Set(p).add(key));
    // Fire at a sensible per-domain lead time (leave-by → leave time, packing →
    // night before, shopping → a couple days out, photo → at the event).
    const remindAtISO = reminderTimeFor({ domain: item.domain, stepId: item.id, eventStartsAtISO: event.starts_at, leaveByISO });
    const res = await createMomentReminderAction({
      familyId, title: item.reminderTitle ?? item.label, remindAtISO, eventId: event.id,
    });
    setPending((p) => { const n = new Set(p); n.delete(key); return n; });
    if (!res.ok) return toastError(res.error ?? 'Could not set reminder');
    success(t('momentsView.reminderSet'));
    if (!prepFailed && !isDone(event.id, item.id)) void setStep(event.id, item.id, true);
  }

  return (
    <div className="module-page">
      <PageHeader
        title={t('moments.moments')}
        description={t('momentsView.yourNextEventsAlreadyPrepped')}
      />

      {departuresFailed && (
        <p role="alert" className="flex flex-wrap items-center gap-2 rounded-xl border border-danger/40 bg-danger/5 px-3 py-2 text-xs text-danger">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden />
          <span>{t('momentsView.couldNotCheckSavedDeparturePlans')}</span>
          <button type="button" onClick={() => router.refresh()} className="font-semibold underline underline-offset-2">{t('momentsView.tryAgain')}</button>
        </p>
      )}

      {prepFailed && (
        <p role="alert" className="flex flex-wrap items-center gap-2 rounded-xl border border-danger/40 bg-danger/5 px-3 py-2 text-xs text-danger">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden />
          <span>{t('momentsView.couldNotLoadYourPrepSteps')}</span>
          <button type="button" onClick={() => router.refresh()} className="font-semibold underline underline-offset-2">{t('momentsView.tryAgain')}</button>
        </p>
      )}

      {!loading && moments.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
          <span className="rounded-full bg-elevated px-2.5 py-1 text-muted">{summary.total} upcoming</span>
          {/* Counted from `done`, so they are unknown — not zero — when the read failed. */}
          {!prepFailed && summary.needPrep > 0 && (
            <span className="rounded-full bg-brand/15 px-2.5 py-1 text-brand-text">{summary.needPrep} {t('moments.needPrep')}</span>
          )}
          {!prepFailed && summary.ready > 0 && (
            <span className="rounded-full bg-emerald-500/15 px-2.5 py-1 text-emerald-500">{summary.ready} ready</span>
          )}
          {summary.conflicts > 0 && (
            <span className="rounded-full bg-amber-500/15 px-2.5 py-1 text-amber-500">{summary.conflicts} conflict{summary.conflicts === 1 ? '' : 's'}</span>
          )}
        </div>
      )}

      {loading ? <SkeletonList /> : readError ? (
        // "Nothing on the horizon" is the whole point of this page. Saying it
        // when the calendar read failed is the page confidently telling a
        // family there is nothing to get ready for.
        <ErrorState message={t('momentsView.couldNotLoadMoments')} onRetry={() => { void refresh(); }} />
      ) : moments.length === 0 ? (
        <EmptyState
          icon={Sparkles}
          title={t('moments.nothingOnTheHorizon')}
          description={t('momentsView.whenYourFamilyHasUpcoming')}
          action={<Link href="/dashboard/calendar" className="btn-cta">{t('moments.openCalendar')}</Link>}
        />
      ) : (
        <div className="space-y-6">
          {groupMoments(moments, (m) => m.event.starts_at, new Date(), { timeZone: clock.timeZone, allDay: (m) => m.event.all_day }).map((group) => (
          <section key={group.bucket}>
            <h2 className="mb-3 flex items-center gap-2 text-sm font-bold uppercase tracking-wide text-muted">
              {bucketLabel[group.bucket]}
              <span className="rounded-full bg-elevated px-1.5 text-[11px] font-semibold text-muted">{group.items.length}</span>
            </h2>
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {group.items.map(({ event, prep }) => {
            const CatIcon = CAT_ICON[prep.category];
            const doneIds = done[event.id] ?? [];
            const total = prep.items.length;
            const complete = prep.items.filter((i) => doneIds.includes(i.id)).length;
            const allReady = complete === total;
            return (
              <section key={event.id} className="flex flex-col rounded-2xl border border-border bg-surface/40 p-4 sm:p-5">
                <div className="mb-3 flex items-start gap-3">
                  <span className={cn('grid h-11 w-11 shrink-0 place-items-center rounded-xl', allReady ? 'bg-emerald-500/15 text-emerald-400' : 'bg-brand/15 text-brand-text')}>
                    {allReady ? <Check className="h-5 w-5" /> : <CatIcon className="h-5 w-5" />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="rounded-full bg-elevated px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted">{CAT_LABEL[prep.category]}</span>
                      <span className="text-xs font-medium text-brand-text">{momentWhen(event.starts_at, event.all_day)}</span>
                    </div>
                    <h2 className="mt-0.5 truncate text-base font-bold">{event.title}</h2>
                    {event.location && <p className="truncate text-xs text-muted">{event.location}</p>}
                    {clashes[event.id]?.length ? (
                      <p className="mt-1 inline-flex items-center gap-1 rounded-lg bg-amber-500/15 px-2 py-1 text-[11px] font-semibold text-amber-500">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                        Overlaps {clashes[event.id][0]}{clashes[event.id].length > 1 ? ` +${clashes[event.id].length - 1}` : ''}
                      </p>
                    ) : null}
                  </div>
                  {/* No count at all while the ticks are unknown: "0/5" would be a claim. */}
                  {!prepFailed && (
                    <span className={cn('shrink-0 text-xs font-semibold tabular-nums', allReady ? 'text-emerald-400' : 'text-muted')}>
                      {allReady ? 'Ready' : `${complete}/${total}`}
                    </span>
                  )}
                </div>

                <ul className="space-y-1.5">
                  {prep.items.map((item) => {
                    const isDone = doneIds.includes(item.id);
                    const DIcon = DOMAIN_ICON[item.domain];
                    const key = `${event.id}:${item.id}`;
                    // Weather step: replace the generic prompt with the real forecast
                    // advisory for the moment's day, when we have one.
                    const wxDay = item.domain === 'weather' ? wxByDate[dayKey(event.starts_at)] : undefined;
                    const adv = wxDay ? weatherAdvisory(wxDay) : null;
                    const label = adv ? adv.label : item.label;
                    const hint = adv ? adv.hint : item.hint;
                    return (
                      <li key={item.id} className={cn('flex items-center gap-3 rounded-xl border px-3 py-2.5 transition', isDone ? 'border-border/50 bg-surface/20' : 'border-border bg-surface/40')}>
                        <button
                          type="button"
                          onClick={() => toggle(event.id, item.id)}
                          // While the ticks are unknown the box states nothing:
                          // aria-pressed="false" and "Mark … done" would each say
                          // "not done" to a screen reader, the claim the hidden
                          // count no longer makes. Dashed, dimmed and inert instead.
                          aria-pressed={prepFailed ? undefined : isDone}
                          disabled={prepFailed}
                          aria-label={prepFailed ? label : isDone ? `Mark "${label}" not done` : `Mark "${label}" done`}
                          className={cn('grid h-6 w-6 shrink-0 place-items-center rounded-md border-2 transition disabled:opacity-50 coarse:min-h-11 coarse:min-w-11',
                            prepFailed ? 'border-dashed border-border text-transparent'
                              : isDone ? 'border-emerald-500 bg-emerald-500 text-white' : 'border-border text-transparent hover:border-brand')}
                        >
                          <Check className="h-3.5 w-3.5" />
                        </button>
                        <span className={cn('grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-elevated', isDone ? 'text-muted/50' : 'text-brand-text')}>
                          <DIcon className="h-4 w-4" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className={cn('truncate text-sm font-medium', isDone && 'text-muted line-through')}>{label}</p>
                          {hint && <p className="truncate text-xs text-muted">{hint}</p>}
                        </div>
                        {item.groceryItems?.length ? (
                          <button
                            type="button"
                            onClick={() => addToList(event, item)}
                            disabled={pending.has(key)}
                            className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-brand/40 bg-brand/5 px-2.5 py-1.5 text-xs font-semibold text-brand-text transition hover:bg-brand/10 disabled:opacity-50"
                          >
                            <Plus className="h-3.5 w-3.5" /> Add {item.groceryItems.length}
                          </button>
                        ) : item.reminderTitle ? (
                          <button
                            type="button"
                            onClick={() => remind(event, item, prep.leaveByISO)}
                            disabled={pending.has(key)}
                            className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-border px-2.5 py-1.5 text-xs font-semibold text-muted transition hover:bg-elevated hover:text-fg disabled:opacity-50"
                          >
                            <Bell className="h-3.5 w-3.5" />{' '}{t('momentsView.remind')}</button>
                        ) : item.actionHref ? (
                          <Link href={item.actionHref} className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-muted transition hover:bg-elevated hover:text-fg coarse:min-h-11 coarse:min-w-11" aria-label={t('itemAction.openTitled', { name: item.label })}>
                            <ChevronRight className="h-4 w-4" />
                          </Link>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}
            </div>
          </section>
          ))}
        </div>
      )}
    </div>
  );
}
