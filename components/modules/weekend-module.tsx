'use client';

import { useEffect, useMemo, useState } from 'react';
import { CalendarHeart, MapPin, Search, ExternalLink, Star, Clock, Navigation, Sparkles, Rss, Plus, Trash2, ChevronDown } from 'lucide-react';
import { useApp } from '@/components/app/app-context';
import { useRealtimeQuery } from '@/lib/hooks/use-realtime-query';
import { createClient } from '@/lib/supabase/client';
import { settle, settleAll } from '@/lib/supabase/settle';
import { readAllAsQuery } from '@/lib/supabase/read-all';
import { localPartsAt } from '@/lib/time/zoned';
import { describeDbError, wroteNoRows } from '@/lib/supabase/errors';
import { useToast } from '@/components/ui/toast';
import { useConfirm } from '@/components/ui/confirm';
import { Input, Select } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { SkeletonList, ErrorState, EmptyState } from '@/components/ui/states';
import { RADIUS_OPTIONS, DEFAULT_RADIUS, DEFAULT_DAYS, categoryMeta, priceRange, isValidZip, PLAN_STATUSES } from '@/lib/weekend/meta';
import type { Tables, WeekendPlanStatus, WeekendFeedKind } from '@/lib/database.types';
import { useLocale, useTranslations } from '@/components/i18n/locale-provider';
import { useFamilyClock, useFormat } from '@/components/i18n/use-format';
import { safeWebLink } from '@/lib/utils/safe-link';

type Event = Tables<'weekend_events'>;
type Plan = Tables<'weekend_plans'>;
type SearchRow = Tables<'weekend_searches'>;
type Feed = Tables<'weekend_feeds'>;

/** The furthest a search looks ahead (the discover route's own limit), so the list holds every window the picker offers. */
const MAX_WINDOW_DAYS = 30;
/** Upcoming events the planner lists, soonest first; past this many the list is the soonest ones. */
const MAX_LISTED_EVENTS = 2000;
const GRACE_MS = 3_600_000;

/** Not over yet: it starts, or ends, within the grace before `now`. An all-day event runs to its end. */
function stillOn(e: Pick<Event, 'starts_at' | 'ends_at'>, now: number): boolean {
  if (!e.starts_at) return false;
  const start = new Date(e.starts_at).getTime();
  const end = e.ends_at ? new Date(e.ends_at).getTime() : Number.NaN;
  return Math.max(start, Number.isNaN(end) ? start : end) >= now - GRACE_MS;
}

function sourceLabel(source: string): string {
  if (source === 'ticketmaster') return 'Ticketmaster';
  if (source === 'seatgeek') return 'SeatGeek';
  if (source.startsWith('feed:')) return source.slice(5);
  return source;
}


export function WeekendModule() {
  const locale = useLocale();
  // Grouped by the family's day and shown on the family's clock (TIME-003);
  // `iso.slice(0, 10)` was Greenwich's day, so an evening event filed under the
  // next one west of it.
  const format = useFormat();
  const clock = useFamilyClock();
  const dayKey = (iso: string) => clock.dayKeyOf(iso);
  const fmtDay = (key: string) => format.fmtDate(key, 'EEEE, MMM d');
  const t = useTranslations();
  // An all-day event (a date with no time: midnight to midnight where the
  // family is) says so, rather than "12:00 AM".
  const isMidnight = (iso: string) => {
    try { const p = localPartsAt(new Date(iso), clock.timeZone); return p.hour === 0 && p.minute === 0; } catch { return false; }
  };
  const allDay = (e: Pick<Event, 'starts_at' | 'ends_at'>) => !!e.starts_at && !!e.ends_at && e.ends_at > e.starts_at
    && isMidnight(e.starts_at) && isMidnight(e.ends_at);
  const fmtTime = (iso: string | null) => (iso ? format.fmtTime(iso) : 'Time TBA');
  const fmtWhen = (e: Pick<Event, 'starts_at' | 'ends_at'>) => (allDay(e) ? t('firstBriefDisplay.allDay') : fmtTime(e.starts_at));
  const askConfirm = useConfirm();
  const { familyId, userId } = useApp();
  const { success, error: toastError, toast } = useToast();

  const { data: events, loading: eventsLoading, error: eventsError, refresh: refreshEvents } = useRealtimeQuery<Event>({
    table: 'weekend_events', familyId, deps: [familyId],
    // The table only grows (every search adds up to ~200 events, and nothing
    // prunes it), and the read was unbounded and unordered: past 1,000 rows
    // PostgREST returned an arbitrary 1,000, the upcoming list could be empty
    // while upcoming events existed, and a shortlisted event fell out of "Your
    // shortlist". Now: the events not yet over within the furthest window,
    // soonest first, paged; and every event a plan points at, wherever it is.
    fetcher: async (sb) => {
      const now = Date.now();
      const lo = new Date(now - GRACE_MS).toISOString();
      const hi = new Date(now + MAX_WINDOW_DAYS * 86_400_000).toISOString();
      const [upcoming, planned] = await settleAll([
        readAllAsQuery<Event>((from, to) => sb.from('weekend_events').select('*').eq('family_id', familyId)
          .or(`starts_at.gte.${lo},ends_at.gte.${lo}`).lte('starts_at', hi)
          .order('starts_at').order('id').range(from, to), { max: MAX_LISTED_EVENTS, failOnMax: false }),
        // Embedded through weekend_plans.event_id → weekend_events.id (0071),
        // a relation the generated types do not declare.
        readAllAsQuery<{ id: string; event: Event | null }>((from, to) => sb.from('weekend_plans').select('id, event:weekend_events(*)')
          .eq('family_id', familyId).order('id').range(from, to) as unknown as PromiseLike<{ data: { id: string; event: Event | null }[] | null; error: { message: string } | null }>),
      ]);
      if (upcoming.error) return { data: null, error: upcoming.error };
      if (planned.error) return { data: null, error: planned.error };
      const byId = new Map((upcoming.data ?? []).map((e) => [e.id, e]));
      for (const plan of planned.data ?? []) if (plan.event && !byId.has(plan.event.id)) byId.set(plan.event.id, plan.event);
      return { data: [...byId.values()], error: null };
    },
  });
  const { data: plans, loading: plansLoading, error: plansError, refresh: refreshPlans } = useRealtimeQuery<Plan>({
    table: 'weekend_plans', familyId, deps: [familyId],
    fetcher: (sb) => sb.from('weekend_plans').select('*').eq('family_id', familyId),
  });
  const { data: searches, loading: searchesLoading, error: searchesError, refresh: refreshSearches } = useRealtimeQuery<SearchRow>({
    table: 'weekend_searches', familyId, deps: [familyId],
    fetcher: (sb) => sb.from('weekend_searches').select('*').eq('family_id', familyId),
  });
  const { data: feeds, loading: feedsLoading, error: feedsError, refresh: refreshFeeds } = useRealtimeQuery<Feed>({
    table: 'weekend_feeds', familyId, deps: [familyId],
    fetcher: (sb) => sb.from('weekend_feeds').select('*').eq('family_id', familyId),
  });

  const loading = eventsLoading || plansLoading || searchesLoading || feedsLoading;
  const error = eventsError || plansError || searchesError || feedsError;
  const refresh = () => { void refreshEvents(); void refreshPlans(); void refreshSearches(); void refreshFeeds(); };

  const [saving, setSaving] = useState(false);

  const [zip, setZip] = useState('');
  const [radius, setRadius] = useState<number>(DEFAULT_RADIUS);
  const [days, setDays] = useState<number>(DEFAULT_DAYS);
  const [busy, setBusy] = useState(false);
  const [touched, setTouched] = useState(false);
  const [showSources, setShowSources] = useState(false);
  const [feedForm, setFeedForm] = useState({ label: '', url: '', kind: 'ics' as WeekendFeedKind });

  // Seed inputs from the most recent search once it loads.
  useEffect(() => {
    if (touched || searches.length === 0) return;
    const latest = [...searches].sort((a, b) => (a.last_run_at < b.last_run_at ? 1 : -1))[0];
    if (latest) { setZip(latest.zip); setRadius(latest.radius_miles); setDays(latest.days); }
  }, [searches, touched]);

  const planByEvent = useMemo(() => new Map(plans.map((p) => [p.event_id, p])), [plans]);

  // Upcoming events within the chosen window, grouped by day.
  const grouped = useMemo(() => {
    const now = Date.now();
    const horizon = now + days * 86_400_000;
    const upcoming = events
      .filter((e) => e.starts_at && stillOn(e, now) && new Date(e.starts_at).getTime() <= horizon)
      .sort((a, b) => (a.starts_at! < b.starts_at! ? -1 : 1));
    const m = new Map<string, Event[]>();
    for (const e of upcoming) { const k = clock.dayKeyOf(e.starts_at!); if (!m.has(k)) m.set(k, []); m.get(k)!.push(e); }
    return [...m.entries()];
  }, [events, days, clock]);

  const savedEvents = useMemo(() => {
    const byId = new Map(events.map((e) => [e.id, e]));
    return plans.map((p) => ({ plan: p, event: byId.get(p.event_id) })).filter((x) => x.event) as { plan: Plan; event: Event }[];
  }, [plans, events]);

  async function discover() {
    // Enter in the ZIP box reaches here too, so a search in flight is not posted twice.
    if (busy) return;
    if (!isValidZip(zip)) return toastError(t('weekendModule.enterAValid5Digit'));
    setBusy(true);
    try {
      const res = await fetch('/api/weekend/discover', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ zip, radius, days }) });
      const data = await res.json();
      if (!res.ok) toastError(data.error || 'Search failed');
      else {
        success(data.count === 1 ? t('weekend.foundOneEventNear', { zip: data.zip }) : data.count > 0 ? t('weekend.foundEventsNear', { n: data.count, zip: data.zip }) : t('weekend.noEventsNear', { zip: data.zip, days: data.days }));
        // A source that did not answer is not a weekend with nothing on: say
        // the list may be missing what it would have found. Saved feeds left
        // for the next search (over the per-search cap, or past its deadline)
        // were not tried, so they are not called unreachable.
        const failed = data.errors && typeof data.errors === 'object' ? Object.keys(data.errors) : [];
        if (failed.some((source) => source !== 'feedsSkipped')) toastError(t('weekend.someSourcesUnreachable'));
        if (failed.includes('feedsSkipped')) toast(t('weekend.someFeedsLeftForNextSearch'), 'info');
      }
      // The events it found and each saved feed's last status, without a reload:
      // these weekend tables are not published to realtime.
      refresh();
    } catch { toastError(t('weekendModule.networkError')); }
    setBusy(false);
  }

  async function setStatus(event: Event, status: WeekendPlanStatus) {
    const existing = planByEvent.get(event.id);
    const sb = createClient();
    const { data: planned, error } = existing
      ? await sb.from('weekend_plans').update({ status }).eq('id', existing.id).select('id')
      : await sb.from('weekend_plans').insert({ family_id: familyId, event_id: event.id, status, created_by: userId }).select('id');
    if (error) toastError(describeDbError(error));
    else if (wroteNoRows(planned)) toastError(t('errors.thatChangeWasNotSaved'));
    else {
      success(existing ? 'Updated' : 'Saved to plans');
      // weekend_plans is not published to realtime: without this the shortlist
      // and the card kept the old status, and Save stayed live for a second plan.
      void refreshPlans();
    }
  }
  async function removePlan(id: string, title: string) {
    if (!(await askConfirm({ title: t('confirm.removeNamed', { name: title }), body: t('confirm.cannotBeUndone') }))) return;
    // Under RLS a refused row comes back with no error and zero rows, which this used to report as done. Audit C1-S9-81.
    const { data: removed2, error } = await createClient().from('weekend_plans').delete().eq('id', id).select('id');
    if (error) toastError(describeDbError(error)); else if (wroteNoRows(removed2)) toastError(t('errors.thatChangeWasNotSaved')); else { success(t('weekendModule.removed')); void refreshPlans(); }
  }

  async function addFeed(e: React.FormEvent) {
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
      if (!feedForm.label.trim() || !feedForm.url.trim()) return toastError(t('weekendModule.nameAndUrlRequired'));
      try { new URL(feedForm.url.trim()); } catch { return toastError(t('weekendModule.enterAValidUrl')); }
      const { error } = await createClient().from('weekend_feeds').insert({ family_id: familyId, label: feedForm.label.trim(), url: feedForm.url.trim(), kind: feedForm.kind, created_by: userId });
      if (error) toastError(describeDbError(error)); else { success(t('weekendModule.sourceAdded')); setFeedForm({ label: '', url: '', kind: 'ics' }); void refreshFeeds(); }
    } finally {
      setSaving(false);
    }
  }
  async function toggleFeed(f: Feed) {
    // Under RLS a refused row comes back with no error and zero rows. Audit C1-S9-81.
    const { data: toggled, error } = await settle(
      createClient().from('weekend_feeds').update({ is_active: !f.is_active }).eq('id', f.id).select('id'));
    if (error) return toastError(describeDbError(error));
    if (wroteNoRows(toggled)) return toastError(t('errors.thatChangeWasNotSaved'));
    void refreshFeeds();
  }
  async function removeFeed(id: string) {
    if (!confirm(t('weekendModule.removeThisSource'))) return;
    const { data: removedFeed, error } = await settle(createClient().from('weekend_feeds').delete().eq('id', id).select('id'));
    if (error) return toastError(describeDbError(error));
    if (wroteNoRows(removedFeed)) return toastError(t('errors.thatChangeWasNotSaved'));
    void refreshFeeds();
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold"><CalendarHeart className="h-6 w-6 text-brand-text" /> {t('weekend.weekendPlanner')}</h1>
        <p className="text-sm text-muted">{t('weekend.typeAZipCodePickHow')}</p>
      </div>

      {/* search bar */}
      <div className="rounded-2xl border border-border bg-surface/40 p-4">
        <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto_auto_auto]">
          <div className="flex items-center gap-2 rounded-xl border border-border bg-surface/60 px-3">
            <MapPin className="h-4 w-4 shrink-0 text-muted" />
            <Input value={zip} inputMode="numeric" maxLength={5} placeholder={t('weekend.zipCodeEG90210')}
              onChange={(e) => { setTouched(true); setZip(e.target.value.replace(/\D/g, '').slice(0, 5)); }}
              onKeyDown={(e) => e.key === 'Enter' && discover()}
              className="h-11 border-0 bg-transparent px-1" />
          </div>
          <Select value={String(radius)} onChange={(e) => { setTouched(true); setRadius(Number(e.target.value)); }} aria-label={t('weekend.searchRadius')} className="h-11 sm:w-36">
            {RADIUS_OPTIONS.map((r) => <option key={r} value={r}>{t('weekend.within')} {r} mi</option>)}
          </Select>
          <Select value={String(days)} onChange={(e) => { setTouched(true); setDays(Number(e.target.value)); }} aria-label={t('weekend.daysAhead')} className="h-11 sm:w-36">
            {[3, 6, 10, 14].map((d) => <option key={d} value={d}>{t('weekend.next')} {d} days</option>)}
          </Select>
          <Button onClick={discover} loading={busy} className="h-11"><Search className="h-4 w-4" /> {t('weekend.findEvents')}</Button>
        </div>
        <button onClick={() => setShowSources((s) => !s)} className="mt-3 flex items-center gap-1 text-xs text-muted hover:text-fg">
          <Rss className="h-3.5 w-3.5" /> {t('weekend.localSources')}{feeds.length ? ` (${feeds.filter((f) => f.is_active).length} active)` : ''}
          <ChevronDown className={`h-3.5 w-3.5 transition ${showSources ? 'rotate-180' : ''}`} />
        </button>
        {showSources && (
          <div className="mt-3 space-y-3 border-t border-border pt-3">
            <p className="text-xs text-muted">{t('weekend.addAnyReliableLocalCalendarA')} <strong>.ics</strong> or <strong>RSS</strong> {t('weekend.linkWeCrawlThemAlongsideTicketmaster')}</p>
            {feeds.length > 0 && (
              <ul className="space-y-1.5">
                {feeds.map((f) => (
                  <li key={f.id} className="flex flex-wrap items-center gap-2 rounded-lg bg-surface/60 p-2 text-sm">
                    <input type="checkbox" checked={f.is_active} onChange={() => toggleFeed(f)} className="h-4 w-4 rounded border-border" title={t('weekend.active')} />
                    <span className="font-medium">{f.label}</span>
                    <span className="rounded bg-elevated px-1.5 py-0.5 text-[10px] uppercase text-muted">{f.kind}</span>
                    {f.last_status && <span className={`text-[11px] ${f.last_status === 'ok' ? 'text-emerald-400' : 'text-rose-400'}`}>{f.last_status === 'ok' ? `✓ ${f.last_count} found` : `⚠ ${f.last_status}`}</span>}
                    <a href={safeWebLink(f.url) ?? undefined} target="_blank" rel="noopener noreferrer" className="truncate text-xs text-muted hover:text-brand-text">{f.url}</a>
                    <button aria-label={t('a11y.delete')} onClick={() => removeFeed(f.id)} className="ml-auto text-muted hover:text-danger"><Trash2 className="h-3.5 w-3.5" /></button>
                  </li>
                ))}
              </ul>
            )}
            <form onSubmit={addFeed} className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_2fr_auto_auto]">
              <Input value={feedForm.label} onChange={(e) => setFeedForm({ ...feedForm, label: e.target.value })} placeholder={t('weekend.nameEGCityCalendar')} className="h-9" />
              <Input value={feedForm.url} onChange={(e) => setFeedForm({ ...feedForm, url: e.target.value })} placeholder="https://…/events.ics" className="h-9" />
              <Select aria-label={t('fieldName.type')} value={feedForm.kind} onChange={(e) => setFeedForm({ ...feedForm, kind: e.target.value as WeekendFeedKind })} className="h-9 sm:w-24"><option value="ics">ICS</option><option value="rss">RSS</option></Select>
              <Button type="submit" loading={saving} size="sm" className="h-9"><Plus className="h-4 w-4" /> Add</Button>
            </form>
          </div>
        )}
      </div>

      {/* saved plans */}
      {savedEvents.length > 0 && (
        <div className="rounded-2xl border border-brand/30 bg-brand/5 p-4">
          <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold text-brand-text"><Star className="h-4 w-4" /> {t('weekend.yourShortlist')}{savedEvents.length})</h2>
          <ul className="space-y-2">
            {savedEvents.map(({ plan, event }) => {
              const st = PLAN_STATUSES.find((s) => s.value === plan.status)!;
              return (
                <li key={plan.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface/60 p-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{categoryMeta(event.category).emoji} {event.title}</p>
                    <p className="text-xs text-muted">{event.starts_at ? `${fmtDay(dayKey(event.starts_at))} · ${fmtWhen(event)}` : 'Date TBA'}{event.venue_name ? ` · ${event.venue_name}` : ''}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <select aria-label={t('fieldName.status')} value={plan.status} onChange={(e) => setStatus(event, e.target.value as WeekendPlanStatus)} className="h-8 rounded-lg border border-border bg-surface px-2 text-xs">
                      {PLAN_STATUSES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
                    </select>
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${st.tone}`}>{st.label}</span>
                    <button onClick={() => removePlan(plan.id, event.title)} className="text-xs text-muted hover:text-danger">{t('weekend.remove')}</button>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {/* discovered events grouped by day */}
      {loading ? <SkeletonList /> : error ? <ErrorState message={t('weekendModule.couldNotLoadWeekendPlanner')} onRetry={refresh} /> : grouped.length === 0 ? (
        <EmptyState icon={Sparkles} title={t('weekend.noUpcomingEventsYet')} description={t('weekendModule.enterYourZipCodeAnd')} />
      ) : (
        <div className="space-y-6">
          {grouped.map(([day, dayEvents]) => (
            <div key={day}>
              <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold text-muted"><Clock className="h-4 w-4" /> {fmtDay(day)} · {dayEvents.length} event{dayEvents.length > 1 ? 's' : ''}</h2>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {dayEvents.map((e) => {
                  const cat = categoryMeta(e.category);
                  const saved = planByEvent.get(e.id);
                  const price = priceRange(e.price_min_cents, e.price_max_cents, locale.code, t);
                  return (
                    <div key={e.id} className="flex flex-col overflow-hidden rounded-2xl border border-border bg-surface/40">
                      {e.image_url
                        // eslint-disable-next-line @next/next/no-img-element
                        ? <img src={e.image_url} alt="" className="h-32 w-full object-cover" loading="lazy" />
                        : <div className="grid h-32 w-full place-items-center bg-elevated text-3xl">{cat.emoji}</div>}
                      <div className="flex flex-1 flex-col p-3">
                        <div className="mb-1 flex flex-wrap items-center gap-1.5">
                          <span className="rounded-full bg-elevated px-2 py-0.5 text-[10px] font-medium text-muted">{cat.emoji} {cat.label}</span>
                          {e.is_family_friendly && <span className="rounded-full bg-blue-500/15 px-2 py-0.5 text-[10px] font-medium text-blue-300">{t('weekend.family')}</span>}
                          <span className="rounded-full bg-elevated px-2 py-0.5 text-[10px] text-muted">{sourceLabel(e.source)}</span>
                        </div>
                        <p className="line-clamp-2 font-semibold">{e.title}</p>
                        <p className="mt-1 text-xs text-muted">{fmtWhen(e)}{e.venue_name ? ` · ${e.venue_name}` : ''}</p>
                        <p className="mt-0.5 flex items-center gap-2 text-xs text-muted">
                          {e.distance_miles != null && <span className="flex items-center gap-0.5"><Navigation className="h-3 w-3" /> {e.distance_miles} mi</span>}
                          {price && <span>· {price}</span>}
                          {e.city && <span>· {e.city}{e.region ? `, ${e.region}` : ''}</span>}
                        </p>
                        <div className="mt-auto flex items-center gap-2 pt-3">
                          {saved ? (
                            <span className="flex items-center gap-1 text-xs font-medium text-brand-text"><Star className="h-3.5 w-3.5 fill-current" /> {PLAN_STATUSES.find((s) => s.value === saved.status)!.label}</span>
                          ) : (
                            <Button size="sm" variant="secondary" onClick={() => setStatus(e, 'interested')}><Star className="h-3.5 w-3.5" /> {t('weekend.save')}</Button>
                          )}
                          {e.url && <a href={safeWebLink(e.url) ?? undefined} target="_blank" rel="noopener noreferrer" className="ml-auto flex items-center gap-1 text-xs text-brand-text hover:underline">{t('weekend.tickets')} <ExternalLink className="h-3 w-3" /></a>}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
