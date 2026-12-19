'use client';

import Link from 'next/link';

import { useCallback, useMemo, useState, useEffect, useRef } from 'react';
import { ChevronLeft, ChevronRight, Plus, MapPin, RefreshCw, Filter, Check, Sparkles, Eye, EyeOff, Users, Columns } from 'lucide-react';
import { useApp } from '@/components/app/app-context';
import { useRealtimeQuery } from '@/lib/hooks/use-realtime-query';
import { readDisplayCalendarOccurrences, CALENDAR_DISPLAY_CONTRACT, CALENDAR_SOURCE_ARCHIVE_ENABLED, type CalendarDisplayOccurrence } from '@/lib/calendar/display-occurrences';
import { bucketCalendarDisplaySpans, calendarDisplayDay, type CalendarDisplaySpan } from '@/lib/calendar/display-spans';
import { addDays as addDateDays, allDayDate, familyFetchRange } from '@/lib/calendar/day';
import { BusynessHeatmap } from '@/components/calendar/busyness-heatmap';
import { describeDbError } from '@/lib/supabase/errors';
import { createCalendarEventAction, updateCalendarEventAction } from '@/app/(app)/dashboard/calendar/actions';
import { newSubmissionId, submissionSettled } from '@/lib/utils/submission-id';
import { useToast } from '@/components/ui/toast';
import { Avatar } from '@/components/ui/avatar';
import { Modal } from '@/components/ui/modal';
import { Input, Textarea, Field, Select } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/app/page-header';
import { AiInsight } from '@/components/ai/ai-insight';
import { SkeletonList, ErrorState } from '@/components/ui/states';
import { eventSchema, fieldErrors } from '@/lib/validation';
import { CalendarOccurrenceDetailModal } from './event-detail-modal';
import { FindTimeModal } from './find-time-modal';
import { RoutinesPanel } from './routines-panel';
import { cn } from '@/lib/utils/cn';
import type { Tables } from '@/lib/database.types';
import { useLocale, useTranslations } from '@/components/i18n/locale-provider';
import { useFamilyClock, useFormat } from '@/components/i18n/use-format';
import { addWallDays, wallDaysInMonth, wallKey, wallMonthStart, wallParts, wallWeekStart, wallFromKey } from '@/lib/time/wall-clock';
import { fromLocalInput, toLocalInput } from '@/lib/time/local-input';

type Event = CalendarDisplayOccurrence;
type NativeEvent = Tables<'calendar_events'>;
type ModalInstance = { scope: object; instance: number };

const CATEGORY_COLORS: Record<string, string> = {
  general: 'bg-brand/20 border-brand/40 text-brand-text',
  school: 'bg-blue-500/20 border-blue-500/40 text-blue-400',
  sports: 'bg-green-500/20 border-green-500/40 text-green-400',
  appointment: 'bg-amber-500/20 border-amber-500/40 text-amber-400',
  medication: 'bg-red-500/20 border-red-500/40 text-red-400',
  maintenance: 'bg-orange-500/20 border-orange-500/40 text-orange-400',
  birthday: 'bg-pink-500/20 border-pink-500/40 text-pink-400',
  holiday: 'bg-teal-500/20 border-teal-500/40 text-teal-400',
  other: 'bg-surface border-border text-muted',
};
const CATEGORY_DOT: Record<string, string> = {
  general: 'bg-brand', school: 'bg-blue-400', sports: 'bg-green-400',
  appointment: 'bg-amber-400', medication: 'bg-red-400', maintenance: 'bg-orange-400',
  birthday: 'bg-pink-400', holiday: 'bg-teal-400', other: 'bg-muted',
};

// "Show" toggles mirror the image's birthday / school / holiday switches.
const SHOW_TOGGLES = [
  { key: 'birthday', labelKey: 'calendarModule.show.birthdays', emoji: '🎁' },
  { key: 'school', labelKey: 'calendarModule.show.schoolEvents', emoji: '🏫' },
  { key: 'holiday', labelKey: 'calendarModule.show.holidays', emoji: '🎉' },
] as const;

// Sentinel "calendar" for events with no assignee (shared / whole-family).
const FAMILY_KEY = '__family__';

const HOURS = Array.from({ length: 24 }, (_, i) => i); // complete family day
const HOUR_HEIGHT = 64; // px per hour

function GoogleGlyph({ size = 13 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 18 18" fill="none"><path d="M17.64 9.205c0-.639-.057-1.252-.164-1.841H9v3.481h4.844a4.14 4.14 0 0 1-1.796 2.716v2.259h2.908c1.702-1.567 2.684-3.875 2.684-6.615Z" fill="#4285F4"/><path d="M9 18c2.43 0 4.467-.806 5.956-2.18l-2.908-2.259c-.806.54-1.837.86-3.048.86-2.344 0-4.328-1.584-5.036-3.711H.957v2.332A8.997 8.997 0 0 0 9 18Z" fill="#34A853"/><path d="M3.964 10.71A5.41 5.41 0 0 1 3.682 9c0-.593.102-1.17.282-1.71V4.958H.957A8.996 8.996 0 0 0 0 9c0 1.452.348 2.827.957 4.042l3.007-2.332Z" fill="#FBBC05"/><path d="M9 3.58c1.321 0 2.508.454 3.44 1.345l2.582-2.58C13.463.891 11.426 0 9 0A8.997 8.997 0 0 0 .957 4.958L3.964 6.29C4.672 4.163 6.656 3.58 9 3.58Z" fill="#EA4335"/></svg>
  );
}

/** Outlook's four-square mark. Inline for the same reason GoogleGlyph is:
 *  no network fetch, and it renders identically in both themes. */
function OutlookGlyph({ size = 13 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <path d="M8.5 1.5H1.5v7h7v-7Z" fill="#0364B8" />
      <path d="M16.5 1.5h-7v7h7v-7Z" fill="#0F78D4" />
      <path d="M8.5 9.5H1.5v7h7v-7Z" fill="#14A0E4" />
      <path d="M16.5 9.5h-7v7h7v-7Z" fill="#28C3F3" />
    </svg>
  );
}

// The grid is built from WALL READINGS (lib/time/wall-clock.ts): Dates whose UTC
// fields read the FAMILY's calendar, so day, week and month arithmetic is the
// family's wherever the phone is (TIME-003), and no device's daylight saving can
// move one of its midnights. They are turned back into real instants with
// `clock.toInstant` before they bound a query, and labelled by `wallKey`.
function weekStart(wallNow: Date, offset = 0): Date {
  return wallWeekStart(wallNow, offset);
}

// Whole weeks from one wall-reading Monday to another: wall readings carry no
// DST, so the difference is an exact multiple of seven days.
function weeksBetween(fromMonday: Date, toMonday: Date): number {
  return Math.round((toMonday.getTime() - fromMonday.getTime()) / (7 * 86400000));
}

function daysOfWeek(monday: Date) {
  return Array.from({ length: 7 }, (_, i) => addWallDays(monday, i));
}

// Columns follow actual elapsed time in each civil day, with distinct fold ticks.
function dayTicks(day: string, clock: { timeZone: string }, locale: string) {
  const interval = calendarDisplayDay(day,clock.timeZone);
  const formatter = new Intl.DateTimeFormat(locale,{ timeZone: clock.timeZone,hour:'2-digit',minute:'2-digit',timeZoneName:'shortOffset'});
  const ticks = [];
  for (let at=interval.start;at<interval.end;at+=3_600_000) ticks.push({at,top:(at-interval.start)/(interval.end-interval.start)*24*HOUR_HEIGHT,label:formatter.format(new Date(at))});
  return ticks;
}
function spanGeometry(span: CalendarDisplaySpan) {
  const actualTop = span.elapsedStartMinutes/span.dayMinutes*24*HOUR_HEIGHT;
  const duration = (span.elapsedEndMinutes-span.elapsedStartMinutes)/span.dayMinutes*24*HOUR_HEIGHT;
  const height = Math.min(Math.max(duration,24),24*HOUR_HEIGHT);
  // Keep the minimum marker/hit target inside the day, including a point at
  // 23:59:59.999. Actual segment timestamps remain unchanged for its label.
  return {top:Math.min(actualTop,24*HOUR_HEIGHT-height),height};
}

// Mini calendar for the right sidebar
function MiniCalendar({ current, onSelect }: { current: Date; onSelect: (d: Date) => void }) {
  const tr = useTranslations();
  const { fmtDate } = useFormat();
  const clock = useFamilyClock();
  const [month, setMonth] = useState(() => wallMonthStart(current));
  const familyToday = clock.wallToday();

  const days = useMemo(() => {
    const startOffset = (wallParts(month).weekday + 6) % 7;
    const cells: (Date | null)[] = Array(startOffset).fill(null);
    for (let i = 0; i < wallDaysInMonth(month); i++) cells.push(addWallDays(month, i));
    return cells;
  }, [month]);

  return (
    <div className="w-full">
      <div className="mb-3 flex items-center justify-between">
        <span className="text-sm font-semibold">{fmtDate(clock.wallKey(month), 'MMMM yyyy')}</span>
        <div className="flex gap-1">
          <button aria-label={tr('a11y.previous')} onClick={() => setMonth(wallMonthStart(month, -1))} className="rounded p-1 hover:bg-elevated"><ChevronLeft className="h-3.5 w-3.5" /></button>
          <button aria-label={tr('a11y.next')} onClick={() => setMonth(wallMonthStart(month, 1))} className="rounded p-1 hover:bg-elevated"><ChevronRight className="h-3.5 w-3.5" /></button>
        </div>
      </div>
      <div className="grid grid-cols-7 gap-0.5 text-center">
        {['M','T','W','T','F','S','S'].map((d, i) => (
          <div key={i} className="py-1 text-[10px] font-semibold text-muted">{d}</div>
        ))}
        {days.map((d, i) => {
          if (!d) return <div key={i} />;
          const isToday = d.getTime() === familyToday.getTime();
          const isSelected = wallKey(d) === wallKey(current);
          return (
            <button key={i} onClick={() => onSelect(d)}
              className={cn('rounded py-1 text-xs transition hover:bg-elevated',
                isSelected && 'bg-brand text-white hover:bg-brand',
                isToday && !isSelected && 'font-bold text-brand-text',
                !isSelected && !isToday && 'text-fg',
              )}>
              {wallParts(d).day}
            </button>
          );
        })}
      </div>
    </div>
  );
}

// Full-month grid view (image's "Month" tab).
function MonthGrid({ gridDays, monthAnchor, eventsByDay, todayStr, onSelect }: {
  gridDays: Date[]; monthAnchor: Date; eventsByDay: Map<string, Event[]>;
  todayStr: string; onSelect: (e: Event) => void;
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="grid grid-cols-7 border-b border-border">
        {['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map((d) => (
          <div key={d} className="border-l border-border py-2 text-center text-[10px] font-semibold uppercase tracking-wide text-muted first:border-l-0">{d}</div>
        ))}
      </div>
      <div className="grid flex-1 auto-rows-fr grid-cols-7">
        {gridDays.map((d, i) => {
          const dStr = wallKey(d);
          const inMonth = wallParts(d).month === wallParts(monthAnchor).month;
          const isToday = dStr === todayStr;
          const evs = eventsByDay.get(dStr) ?? [];
          return (
            <div key={i} className={cn('min-h-[88px] overflow-hidden border-l border-t border-border p-1', !inMonth && 'bg-surface/30')}>
              <div className={cn('mb-1 flex h-6 w-6 items-center justify-center rounded-full text-xs', isToday ? 'bg-brand font-bold text-white' : inMonth ? 'text-fg' : 'text-muted')}>{wallParts(d).day}</div>
              <div className="space-y-0.5">
                {evs.slice(0, 3).map((e) => (
                  <button key={e.occurrenceKey} data-calendar-day={dStr} data-occurrence-key={e.occurrenceKey} onClick={() => onSelect(e)}
                    className={cn('flex w-full items-center gap-1 truncate rounded border px-1 py-0.5 text-left text-[10px]', CATEGORY_COLORS[e.category ?? 'other'] ?? CATEGORY_COLORS.other)}>
                    <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', CATEGORY_DOT[e.category ?? 'other'] ?? 'bg-muted')} />
                    <span className="truncate">{e.title ?? '—'}</span>
                  </button>
                ))}
                {evs.length > 3 && <div className="px-1 text-[9px] text-muted">+{evs.length - 3} more</div>}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function CalendarModule() {
  const tr = useTranslations();
  const locale = useLocale();
  const { fmtDate, fmtTime } = useFormat();
  const clock = useFamilyClock();
  const { familyId, userId, members, selfMember } = useApp();
  const [openScope, setOpenScope] = useState<ModalInstance | null>(null);
  const [findScope, setFindScope] = useState<ModalInstance | null>(null);
  const [selection, setSelection] = useState<{ scope: object; origin: 'grid' | 'upcoming'; key: string } | null>(null);
  const [, setTodayRevision] = useState(0);

  // The event chip is a <div> in all five views and was openable with a mouse
  // and by no other means: not focusable, so Tab never reached it and Enter
  // never fired. WCAG 2.1.1. It cannot become a real <button> without
  // restyling five layouts, so it takes the button role, a tab stop and this
  // handler — one copy rather than five, because five copies is five chances
  // for one view to drift.
  //
  // No aria-label: role="button" takes its name from its contents, and the chip
  // already shows the title and the time. A fixed label would replace that with
  // something less useful and break WCAG 2.5.3 Label in Name.
  const openOnKey = (ev: React.KeyboardEvent, event: Event, origin: 'grid' | 'upcoming' = 'grid') => {
    if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); setSelected(event, origin); }
  };
  const [editor, setEditor] = useState<(ModalInstance & { event: NativeEvent }) | null>(null);
  const [weekOffset, setWeekOffset] = useState(0);
  const [filterCategory, setFilterCategory] = useState<string>('all');
  const [catMenu, setCatMenu] = useState(false);
  const [memberMenu, setMemberMenu] = useState(false);

  // Escape closes either filter menu.
  //
  // This is the keyboard half of the click-outside scrim below. The scrim is a
  // mouse affordance and is `aria-hidden`, which is honest — but `aria-hidden`
  // also silences the two lint rules that were pointing at it, so without this
  // the menus would have had NO keyboard dismissal at all and nothing left to
  // say so. A keyboard user could open one and then only get out of it by
  // choosing something. Same shape as components/app/ai-orb.tsx:39.
  useEffect(() => {
    if (!catMenu && !memberMenu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setCatMenu(false);
      setMemberMenu(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [catMenu, memberMenu]);
  const [view, setView] = useState<'day' | 'week' | 'month'>('week');
  // Per-member / per-category visibility (the image's Calendars + Show toggles).
  const [hiddenMembers, setHiddenMembers] = useState<Set<string>>(new Set());
  const [hiddenCategories, setHiddenCategories] = useState<Set<string>>(new Set());
  // Side-by-side per-member columns for the focused day (opt-in checkbox).
  const [splitByMember, setSplitByMember] = useState(false);
  const [gcalConnected, setGcalConnected] = useState<boolean | null>(null);
  // Outlook carries TWO flags where Google carries one. `connected` is the same
  // question; `configured` asks whether the server even holds Microsoft OAuth
  // credentials. They are independent — an unconfigured deployment is never
  // connected, but a configured one usually is not either — and conflating them
  // would either hide the button on every deployment that has not registered an
  // Entra app yet, or promise a connection the server cannot complete.
  const [outlookStatus, setOutlookStatus] = useState<{ configured: boolean; connected: boolean } | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [mobileDayIndex, setMobileDayIndex] = useState(() => (wallParts(clock.wallNow()).weekday + 6) % 7); // 0=Mon
  const { success, error: toastError } = useToast();
  const gridRef = useRef<HTMLDivElement>(null);

  const todayKeyForUpcoming = clock.todayKey();
  const monday = useMemo(() => weekStart(wallFromKey(todayKeyForUpcoming), weekOffset), [weekOffset,todayKeyForUpcoming]);
  const days = useMemo(() => daysOfWeek(monday), [monday]);

  // Month grid window — also the fetch window, so week / day / month all share
  // one query (it always covers the visible week too).
  const monthAnchor = useMemo(() => wallMonthStart(monday), [monday]);
  const monthGridStart = useMemo(() => wallWeekStart(monthAnchor), [monthAnchor]);
  const monthGridDays = useMemo(
    () => Array.from({ length: 42 }, (_, i) => addWallDays(monthGridStart, i)),
    [monthGridStart],
  );
  const fetchEnd = useMemo(() => addWallDays(monthGridStart, 42), [monthGridStart]);
  // The grid's dates, and the instants a read of them must span: timed rows
  // between the family's midnights (not the phone's), all-day rows between the
  // UTC midnights of the grid's first and last-plus-one dates — an all-day row
  // is a DATE stored on that date in UTC (lib/calendar/day.ts). The fetch
  // window is the union, so it starts at the grid's first UTC date west of
  // Greenwich, where the family's midnight comes after it.
  const gridFirstDay = useMemo(() => wallKey(monthGridStart), [monthGridStart]);
  const gridEndDay = useMemo(() => wallKey(fetchEnd), [fetchEnd]);
  const fetchRange = useMemo(
    () => familyFetchRange(gridFirstDay, gridEndDay, clock.timeZone),
    [gridFirstDay, gridEndDay, clock.timeZone],
  );

  useEffect(() => {
    let active = true; // no provider status lands after unmount (MAIN-F-D09)
    fetch('/api/google/calendar/sync').then(r => r.json()).then((d: { connected: boolean }) => { if (active) setGcalConnected(d.connected); }).catch(() => { if (active) setGcalConnected(false); });
    // Independent of the Google probe on purpose: one provider being unreachable
    // must never decide what the other's control says. On any failure this
    // settles to "configured, not connected", which renders the Connect link —
    // and that link is safe even when the server holds no credentials, because
    // /api/sync/microsoft/auth redirects to the setup page rather than erroring.
    fetch('/api/sync/microsoft/status')
      .then(r => r.json())
      .then((d: { configured?: boolean; connected?: boolean }) => {
        if (active) setOutlookStatus({ configured: d.configured !== false, connected: d.connected === true });
      })
      .catch(() => { if (active) setOutlookStatus({ configured: true, connected: false }); });
    const params = new URLSearchParams(window.location.search);
    if (params.get('gcal') === 'connected') { success(tr('calendarModule.googleCalendarConnected')); window.history.replaceState({}, '', window.location.pathname); }
    else if (params.get('gcal') === 'error') { toastError(tr('calendarModule.googleCalendarConnectionFailed')); window.history.replaceState({}, '', window.location.pathname); }
    else if (params.get('gcal') === 'not_configured') { toastError(tr('calendarModule.googleCalendarNotConfigured')); window.history.replaceState({}, '', window.location.pathname); }
    return () => { active = false; };
  }, [success, toastError]); // eslint-disable-line react-hooks/exhaustive-deps

  // Start near the daytime portion; users can scroll through the complete day.
  useEffect(() => {
    if (gridRef.current) gridRef.current.scrollTop = HOUR_HEIGHT * 7;
  }, []);

  const query = useRealtimeQuery<Event>({
    table: 'calendar_events', familyId, deps: [familyId, userId, gridFirstDay, gridEndDay, clock.timeZone, CALENDAR_DISPLAY_CONTRACT, CALENDAR_SOURCE_ARCHIVE_ENABLED],
    // Include ongoing intervals and every recurring series that can occupy the
    // grid. A series or multi-day occurrence can begin before its first date.
    fetcher: (supabase) => readDisplayCalendarOccurrences(supabase, familyId, {
      timedFrom: fetchRange.timedFrom.toISOString(), timedTo: fetchRange.timedTo.toISOString(),
      allDayFromDay: gridFirstDay, allDayToDay: gridEndDay,
    }, clock.timeZone, { overlap: true }),
  });
  const upcomingEndDay = addDateDays(todayKeyForUpcoming,7);
  const upcomingRange = useMemo(() => familyFetchRange(todayKeyForUpcoming,upcomingEndDay,clock.timeZone), [todayKeyForUpcoming,upcomingEndDay,clock.timeZone]);
  const upcomingQuery = useRealtimeQuery<Event>({
    table:'calendar_events',familyId,
    deps:['calendar-upcoming-v1',familyId,userId,todayKeyForUpcoming,upcomingEndDay,clock.timeZone,CALENDAR_DISPLAY_CONTRACT,CALENDAR_SOURCE_ARCHIVE_ENABLED],
    // The sidebar's complete seven-day read is independent of grid navigation.
    fetcher:(supabase) => readDisplayCalendarOccurrences(supabase,familyId,{
      timedFrom:upcomingRange.timedFrom.toISOString(),timedTo:upcomingRange.timedTo.toISOString(),
      allDayFromDay:todayKeyForUpcoming,allDayToDay:upcomingEndDay,
    },clock.timeZone,{overlap:true}),
  });
  const { loading, error,refresh:refreshGrid } = query;
  const {refresh:refreshUpcoming}=upcomingQuery;
  const data = useMemo(() => error || loading || query.stale ? [] : query.data, [error,loading,query.stale,query.data]);
  const upcomingData = useMemo(() => upcomingQuery.error || upcomingQuery.loading || upcomingQuery.stale ? [] : upcomingQuery.data,
    [upcomingQuery.error,upcomingQuery.loading,upcomingQuery.stale,upcomingQuery.data]);
  const ownerScopeKey = JSON.stringify([familyId,userId,clock.timeZone]);
  const ownerScope = useMemo(() => ({ownerScopeKey}), [ownerScopeKey]);
  const currentOwnerScope = useRef(ownerScope);currentOwnerScope.current=ownerScope;
  const selectionScope = JSON.stringify([familyId, userId, gridFirstDay, gridEndDay, clock.timeZone]);
  const actionScope = useMemo(() => ({ selectionScope,ownerScope }), [selectionScope,ownerScope]);
  const upcomingScope = useMemo(() => ({ownerScope,todayKeyForUpcoming,upcomingEndDay}), [ownerScope,todayKeyForUpcoming,upcomingEndDay]);
  const currentActionScope = useRef(actionScope);currentActionScope.current = actionScope;
  const currentUpcomingScope = useRef(upcomingScope);currentUpcomingScope.current=upcomingScope;
  const currentSelection = useRef(selection);currentSelection.current=selection;
  const selectableRows = useRef({grid:data,upcoming:upcomingData});selectableRows.current={grid:data,upcoming:upcomingData};
  const refresh = useCallback(async () => {
    if(currentOwnerScope.current!==ownerScope)return;
    await Promise.all([refreshGrid(),refreshUpcoming()]);
  }, [ownerScope,refreshGrid,refreshUpcoming]);
  const currentRefresh = useRef(refresh);currentRefresh.current=refresh;
  const modalSequence = useRef(0);
  const currentDraft = useRef(openScope);currentDraft.current=openScope;
  const currentFind = useRef(findScope);currentFind.current=findScope;
  const currentEditor = useRef(editor);currentEditor.current=editor;
  const open = openScope?.scope === actionScope;
  const findOpen = findScope?.scope === actionScope;
  const editing = editor?.scope === actionScope ? editor.event : null;
  const setOpen = (value: boolean) => { if (currentActionScope.current === actionScope) { const next=value?{scope:actionScope,instance:++modalSequence.current}:null;currentDraft.current=next;setOpenScope(next); } };
  const setFindOpen = (value: boolean) => { if (currentActionScope.current === actionScope) { const next=value?{scope:actionScope,instance:++modalSequence.current}:null;currentFind.current=next;setFindScope(next); } };
  const setEditing = (event: NativeEvent | null) => { if (currentActionScope.current === actionScope) { const next=event?{scope:actionScope,instance:++modalSequence.current,event}:null;currentEditor.current=next;setEditor(next); } };
  const closeDraft = () => { if(!openScope || currentActionScope.current!==actionScope || currentDraft.current!==openScope)return false;setOpen(false);return true; };
  const closeFind = () => { if(!findScope || currentActionScope.current!==actionScope || currentFind.current!==findScope)return false;setFindOpen(false);return true; };
  const closeEditor = () => { if(!editor || currentActionScope.current!==actionScope || currentEditor.current!==editor)return false;setEditing(null);return true; };
  const setSelected = (event: Event, origin:'grid'|'upcoming'='grid') => {
    const scope=origin==='grid'?actionScope:upcomingScope;
    if((origin==='grid'?currentActionScope:currentUpcomingScope).current===scope && selectableRows.current[origin].some(row=>row.occurrenceKey===event.occurrenceKey)) {
      const next={scope,origin,key:event.occurrenceKey};
      // Retire callbacks synchronously, before React commits the new selection.
      currentSelection.current=next;setSelection(next);
    }
  };
  const closeSelection = () => {
    if(!selection || currentSelection.current!==selection || (selection.origin==='grid'?currentActionScope:currentUpcomingScope).current!==selection.scope)return false;
    currentSelection.current=null;setSelection(null);return true;
  };


  useEffect(() => {
    // Wake on the actual next family-date boundary, including DST and skipped
    // midnights. Foregrounding a suspended tab also recomputes the date window.
    let timer:ReturnType<typeof setTimeout>|undefined;
    try { timer=setTimeout(()=>setTodayRevision(n=>n+1),Math.max(1,calendarDisplayDay(todayKeyForUpcoming,clock.timeZone).end-Date.now())); }
    catch { /* Invalid zones are refused by the display readers. */ }
    const onFocus=()=>setTodayRevision(n=>n+1);
    window.addEventListener('focus',onFocus);
    return()=>{if(timer!==undefined)clearTimeout(timer);window.removeEventListener('focus',onFocus);};
  }, [todayKeyForUpcoming,clock.timeZone]);
  useEffect(() => {
    if (!CALENDAR_SOURCE_ARCHIVE_ENABLED) return;
    const onFocus = () => { void refresh(); };
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') {setTodayRevision(n=>n+1);void refresh();} }, 60_000);
    window.addEventListener('focus', onFocus);
    return () => { window.clearInterval(timer); window.removeEventListener('focus', onFocus); };
  }, [refresh]);

  const memberById = useMemo(() => new Map(members.map(m => [m.id, m])), [members]);

  const filtered = useMemo(() => {
    return data.filter((e) => {
      if (filterCategory !== 'all' && e.category !== filterCategory) return false;
      if (hiddenCategories.has(e.category ?? 'other')) return false;
      const mk = e.assignee_id ?? FAMILY_KEY;
      if (hiddenMembers.has(mk)) return false;
      return true;
    });
  }, [data, filterCategory, hiddenCategories, hiddenMembers]);

  // Civil DATE spans and actual timed overlap produce layout metadata only.
  // A failed projection must never expose an otherwise plausible partial grid.
  const spanResult = useMemo(() => {
    try { return {buckets:bucketCalendarDisplaySpans(filtered,gridFirstDay,gridEndDay,clock.timeZone),failed:false}; }
    catch { return {buckets:new Map<string,CalendarDisplaySpan[]>(),failed:true}; }
  }, [filtered,gridFirstDay,gridEndDay,clock.timeZone]);
  const spansByDay = spanResult.buckets;
  const timedByDay = useMemo(() => new Map([...spansByDay].map(([day,spans]) => [day,spans.filter(span => !span.occurrence.all_day)])), [spansByDay]);
  const allDayByDay = useMemo(() => new Map([...spansByDay].map(([day,spans]) => [day,spans.filter(span => span.occurrence.all_day).map(span => span.occurrence)])), [spansByDay]);
  const eventsByDay = useMemo(() => new Map([...spansByDay].map(([day,spans]) => [day,spans.map(span => span.occurrence)])), [spansByDay]);
  const familyToday = clock.wallToday();
  const upcomingProjection = useMemo(() => {
    if(upcomingQuery.loading || upcomingQuery.stale || upcomingQuery.error)return {buckets:new Map<string,CalendarDisplaySpan[]>(),failed:false};
    const visible=upcomingData.filter(e => (filterCategory==='all'||e.category===filterCategory) && !hiddenCategories.has(e.category??'other') && !hiddenMembers.has(e.assignee_id??FAMILY_KEY));
    try{return {buckets:bucketCalendarDisplaySpans(visible,todayKeyForUpcoming,upcomingEndDay,clock.timeZone),failed:false};}
    catch{return {buckets:new Map<string,CalendarDisplaySpan[]>(),failed:true};}
  }, [upcomingData,upcomingQuery.loading,upcomingQuery.stale,upcomingQuery.error,filterCategory,hiddenCategories,hiddenMembers,todayKeyForUpcoming,upcomingEndDay,clock.timeZone]);
  const upcomingError = upcomingQuery.error || (upcomingProjection.failed || upcomingQuery.stale && !upcomingQuery.loading ? tr('globalError.somethingWentWrong') : null);
  const upcomingByDay = useMemo(() => {
    let remaining=8;
    return [...upcomingProjection.buckets].flatMap(([day,spans]) => {
      const rows=spans.slice(0,remaining);remaining-=rows.length;
      return rows.length ? [[day,rows] as [string,CalendarDisplaySpan[]]] : [];
    });
  }, [upcomingProjection.buckets]);

  const selected = selection && !(selection.origin==='grid'?spanResult.failed:upcomingProjection.failed) && selection.scope===(selection.origin==='grid'?actionScope:upcomingScope)
    ? (selection.origin==='grid'?data:upcomingData).find(event=>event.occurrenceKey===selection.key) ?? null : null;

  async function syncGoogle() {
    setSyncing(true);
    try {
      const res = await fetch('/api/google/calendar/sync', { method: 'POST' });
      const json = await res.json() as { synced?: number; error?: string; reconnect?: boolean };
      // A revoked or expired Google grant is not a failed sync — it is a
      // disconnected calendar. The server has already cleared the dead token,
      // so flipping this flag swaps the Sync button back to Connect Google, and
      // the toast names the one thing the user can actually do about it. Left
      // as a generic "Sync failed" this recurred weekly with no way forward.
      if (json.reconnect) {
        setGcalConnected(false);
        toastError(json.error ?? tr('sync.googleAccessExpiredReconnect'));
        return;
      }
      if (json.error) throw new Error(json.error);
      success(tr('modules.syncedEvents', { count: json.synced ?? 0 })); void refresh();
    } catch (err) { toastError(describeDbError(err, tr('calendarModule.syncFailed'))); }
    finally { setSyncing(false); }
  }

  function toggleMember(key: string) {
    setHiddenMembers((prev) => { const n = new Set(prev); n.has(key) ? n.delete(key) : n.add(key); return n; });
  }
  function toggleCategory(key: string) {
    setHiddenCategories((prev) => { const n = new Set(prev); n.has(key) ? n.delete(key) : n.add(key); return n; });
  }

  // Navigation honours the active view (day → ±1 day, week → ±1 week, month → ±1 month).
  function navStep(dir: -1 | 1) {
    if (view === 'month') {
      // Four weeks can still be the same month. The grid's month comes from
      // its Monday, so choose the first Monday inside the adjacent month;
      // the Monday before its first could put the label in the old month.
      const targetMonday = wallWeekStart(addWallDays(wallMonthStart(monday, dir), 6));
      setWeekOffset(weeksBetween(weekStart(clock.wallNow()), targetMonday));
      return;
    }
    if (view === 'day') {
      setMobileDayIndex((i) => {
        const ni = i + dir;
        if (ni < 0) { setWeekOffset((w) => w - 1); return 6; }
        if (ni > 6) { setWeekOffset((w) => w + 1); return 0; }
        return ni;
      });
      return;
    }
    setWeekOffset((w) => w + dir);
  }
  function goToday() {
    setWeekOffset(0);
    setMobileDayIndex((wallParts(clock.wallNow()).weekday + 6) % 7);
  }

  const todayStr = clock.todayKey();

  // Columns rendered by the time-grid: one day in day-view, the week otherwise.
  const gridColumns = view === 'day' ? [days[mobileDayIndex]] : days;

  // Mobile day data
  const mobileDay = days[mobileDayIndex];
  const mobileDayStr = mobileDay ? wallKey(mobileDay) : '';
  const mobileDayTimed = timedByDay.get(mobileDayStr) ?? [];
  const mobileDayAllDay = allDayByDay.get(mobileDayStr) ?? [];

  // Desktop time-grid columns: normally one per day (week / day view). When
  // "split by person" is on, the FOCUSED DAY is instead broken into one column
  // per visible member, so families can compare everyone's day side by side.
  // A member's column shows events assigned to them plus shared/family events.
  const visibleMembers = members.filter((m) => !hiddenMembers.has(m.id));
  const splitActive = splitByMember && visibleMembers.length > 0;
  const gridCols = splitActive
    ? visibleMembers.map((m) => {
        const own = (e: Event) => e.assignee_id === m.id || !e.assignee_id;
        return {
          key: m.id,
          date: mobileDay,
          isToday: mobileDayStr === todayStr,
          timed: (timedByDay.get(mobileDayStr) ?? []).filter(span => own(span.occurrence)),
          allDay: (allDayByDay.get(mobileDayStr) ?? []).filter(own),
          member: { name: m.display_name, color: m.color as string | null },
        };
      })
    : gridColumns.map((d) => {
        const dStr = wallKey(d);
        return {
          key: dStr,
          date: d,
          isToday: dStr === todayStr,
          timed: timedByDay.get(dStr) ?? [],
          allDay: allDayByDay.get(dStr) ?? [],
          member: undefined as { name: string; color: string | null } | undefined,
        };
      });

  const gridError = error || (spanResult.failed || query.stale && !loading ? tr('globalError.somethingWentWrong') : null);

  // Grid Dates are wall-clock Dates, so they are labelled by the day they READ
  // (a DATE key), never converted as if they were instants.
  const dateLabel = view === 'month'
    ? fmtDate(clock.wallKey(monthAnchor), 'MMMM yyyy')
    : view === 'day' || splitActive
      // Split view compares members on one day, so label the focused day, not the week span.
      ? fmtDate(clock.wallKey(days[mobileDayIndex]), 'EEEE, MMM d, yyyy')
      : `${fmtDate(clock.wallKey(days[0]), 'MMM d')} – ${fmtDate(clock.wallKey(days[6]), 'MMM d, yyyy')}`;

  // "Calendars" list: every member + a synthetic whole-family entry.
  const calendarRows = [
    ...members.map((m) => ({ key: m.id, label: m.user_id === userId ? tr('calendarModule.nameMe', { name: m.display_name }) : m.display_name, color: m.color })),
    { key: FAMILY_KEY, label: tr('calendarModule.family'), color: null as string | null },
  ];

  return (
    <div className="module-with-sidebar">
      {/* Main calendar area */}
      <div className="module-main">
        {/* Top bar */}
        <div className="module-page flex-shrink-0 border-b border-border">
          <PageHeader
            title={tr('calendar.calendar')}
            description={tr('calendarModule.stayOnTopOfYour')}
            action={
              <div className="flex items-center gap-2">
                {/* Outlook sits to the LEFT of Google, and renders as soon as the
                    probe answers — including when it answers "not configured".
                    A plain <a>, like the Google control: no click handler, no
                    JS state machine to get stuck in, so it cannot land in a
                    half-pressed state and a middle-click still opens a tab.
                    /api/sync/microsoft/auth resolves every case itself —
                    signed out, unconfigured, or ready — which is why this needs
                    no branching beyond connected vs not. */}
                {/* Until a probe answers, an invisible stand-in holds its
                    control's place: nothing to press or read, and the header
                    does not grow when the control arrives. The two arriving
                    moved the week down 120 px on a 1280 px screen (PERF-001). */}
                {outlookStatus === null && (
                  <span aria-hidden="true" className="btn-inline invisible">
                    <OutlookGlyph /> {tr('calendar.connectOutlook')}
                  </span>
                )}
                {outlookStatus?.connected === false && (
                  <a
                    href="/api/sync/microsoft/auth"
                    className="btn-inline"
                    title={outlookStatus.configured
                      ? tr('calendar.connectOutlookTitle')
                      : tr('calendar.connectOutlookSetupTitle')}
                  >
                    <OutlookGlyph /> {tr('calendar.connectOutlook')}
                  </a>
                )}
                {outlookStatus?.connected === true && (
                  <Link href="/dashboard/sync/accounts/microsoft" className="btn-inline">
                    <OutlookGlyph /> {tr('calendar.outlookConnected')}
                  </Link>
                )}
                {gcalConnected === null && (
                  <span aria-hidden="true" className="btn-inline invisible">
                    <GoogleGlyph /> {tr('calendar.connectGoogle')}
                  </span>
                )}
                {gcalConnected === false && (
                  <a href="/api/google/calendar/auth" className="btn-inline">
                    <GoogleGlyph /> {tr('calendar.connectGoogle')}
                  </a>
                )}
                {gcalConnected && (
                  <button onClick={syncGoogle} disabled={syncing} className="btn-inline">
                    <RefreshCw className={cn('h-3 w-3', syncing && 'animate-spin')} />
                    {syncing ? 'Syncing...' : 'Sync'}
                  </button>
                )}
                <AiInsight kind="calendar" />
                <button onClick={() => setFindOpen(true)} className="btn-inline">
                  <Sparkles className="h-3.5 w-3.5" /> {tr('calendar.findATime')}
                </button>
                <Button size="sm" onClick={() => setOpen(true)}>
                  <Plus className="h-4 w-4" /> {tr('calendar.addEvent')}
                </Button>
              </div>
            }
          />

          {/* Nav + view switcher row */}
          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
            <div className="flex items-center gap-2">
              <button onClick={goToday} className="btn-inline">{tr('calendar.today')}</button>
              <div className="flex items-center gap-1">
                <button onClick={() => navStep(-1)} aria-label={tr('calendar.previous')} className="rounded-lg p-1.5 hover:bg-elevated transition"><ChevronLeft className="h-4 w-4" /></button>
                <button onClick={() => navStep(1)} aria-label={tr('calendar.next')} className="rounded-lg p-1.5 hover:bg-elevated transition"><ChevronRight className="h-4 w-4" /></button>
              </div>
              <span className="text-sm font-semibold">{dateLabel}</span>
            </div>

            <div className="ml-auto flex items-center gap-2">
              <div className="tab-bar">
                {(['day', 'week', 'month'] as const).map(v => (
                  <button key={v} onClick={() => setView(v)}
                    className={cn('tab-item capitalize', view === v ? 'tab-item-active' : 'tab-item-inactive')}>
                    {v}
                  </button>
                ))}
              </div>

              <div className="relative">
                <button onClick={() => setCatMenu(v => !v)}
                  className={cn('btn-inline', filterCategory !== 'all' && 'text-brand-text')}>
                  <Filter className="h-3.5 w-3.5" /> {filterCategory === 'all' ? 'Filters' : filterCategory[0].toUpperCase() + filterCategory.slice(1)}
                </button>
                {catMenu && (
                  <>
                    {/* A click-outside scrim, not a control: there is nothing here to
                        activate, so it gets no role and no tab stop — an invisible
                        full-screen layer in the tab order would be worse than the
                        mouse-only dismiss it replaces. The keyboard equivalent is
                        Escape, handled on the menu itself. */}
                    <div aria-hidden className="fixed inset-0 z-10" onClick={() => setCatMenu(false)} />
                    <div className="absolute right-0 z-20 mt-1 max-h-64 w-44 overflow-y-auto rounded-xl border border-border bg-elevated shadow-lg">
                      {(['all', 'general', 'school', 'sports', 'appointment', 'medication', 'maintenance', 'birthday', 'holiday', 'other'] as const).map(c => (
                        <button key={c} onClick={() => { setFilterCategory(c); setCatMenu(false); }}
                          className={cn('flex w-full items-center justify-between px-3 py-2 text-left text-xs hover:bg-surface transition capitalize',
                            filterCategory === c && 'text-brand-text font-semibold')}>
                          {c === 'all' ? 'All categories' : c}
                          {filterCategory === c && <Check className="h-3.5 w-3.5" />}
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>

              {/* People / member-visibility popover (works on every screen size). */}
              <div className="relative">
                <button onClick={() => setMemberMenu(v => !v)} aria-label={tr('calendar.memberCalendars')}
                  className={cn('grid h-9 w-9 place-items-center rounded-full border border-border transition hover:bg-elevated coarse:min-h-11 coarse:min-w-11', hiddenMembers.size > 0 && 'text-brand-text')}>
                  <Users className="h-4 w-4" />
                </button>
                {memberMenu && (
                  <>
                    {/* A click-outside scrim, not a control: there is nothing here to
                        activate, so it gets no role and no tab stop — an invisible
                        full-screen layer in the tab order would be worse than the
                        mouse-only dismiss it replaces. The keyboard equivalent is
                        Escape, handled on the menu itself. */}
                    <div aria-hidden className="fixed inset-0 z-10" onClick={() => setMemberMenu(false)} />
                    <div className="absolute right-0 z-20 mt-1 max-h-72 w-52 overflow-y-auto rounded-xl border border-border bg-elevated p-1.5 shadow-lg">
                      <p className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-muted">{tr('calendar.calendars')}</p>
                      {calendarRows.map((row) => {
                        const visible = !hiddenMembers.has(row.key);
                        return (
                          <button key={row.key} onClick={() => toggleMember(row.key)}
                            className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs hover:bg-surface transition">
                            <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: row.color ?? 'var(--brand, #7c5cff)' }} />
                            <span className={cn('flex-1 truncate', !visible && 'text-muted line-through')}>{row.label}</span>
                            {visible ? <Eye className="h-3.5 w-3.5 text-muted" /> : <EyeOff className="h-3.5 w-3.5 text-muted" />}
                          </button>
                        );
                      })}
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* While the window loads, its stand-in takes about the room the view
            will, so the footer and the busyness map below do not jump
            (PERF-001): below md one card, about an empty day; from md the week
            grid's 24 hours. A three-card list stood in for both. */}
        {loading ? <>
          <SkeletonList count={1} className="flex-1 p-4 md:hidden" />
          <div className="hidden flex-1 md:block" style={{ minHeight: HOURS.length * HOUR_HEIGHT }}>
            <SkeletonList className="p-4" />
          </div>
        </> : gridError ? <ErrorState message={gridError} onRetry={query.refresh} /> : <>
        {/* ===== MOBILE DAY VIEW (below md) ===== */}
        <div className="flex flex-1 flex-col overflow-y-auto md:hidden">
          {/* Mobile day selector */}
          <div className="flex items-center justify-between border-b border-border px-4 py-3">
            <button aria-label={tr('a11y.previous')} onClick={() => setMobileDayIndex(i => (i - 1 + 7) % 7)} className="rounded-lg p-1.5 hover:bg-elevated transition">
              <ChevronLeft className="h-5 w-5" />
            </button>
            <div className="text-center">
              <div className="text-xs font-semibold uppercase tracking-wide text-muted">
                {fmtDate(mobileDayStr, 'EEEE')}
              </div>
              <div className={cn('text-lg font-bold', mobileDayStr === todayStr ? 'text-brand-text' : 'text-fg')}>
                {fmtDate(mobileDayStr, 'MMM d')}
              </div>
            </div>
            <button aria-label={tr('a11y.next')} onClick={() => setMobileDayIndex(i => (i + 1) % 7)} className="rounded-lg p-1.5 hover:bg-elevated transition">
              <ChevronRight className="h-5 w-5" />
            </button>
          </div>

          {/* Mobile day events */}
          <div className="flex-1 space-y-1 p-4">
            {/* All-day events */}
            {mobileDayAllDay.map(e => (
              <div key={e.occurrenceKey} data-calendar-day={mobileDayStr} data-occurrence-key={e.occurrenceKey} onClick={() => setSelected(e)} onKeyDown={(ev) => openOnKey(ev, e)} role="button" tabIndex={0} className={cn('focus-ring cursor-pointer rounded-lg border p-3 transition hover:shadow-md', CATEGORY_COLORS[e.category ?? 'other'] ?? CATEGORY_COLORS.other)}>
                <div className="text-[10px] font-semibold uppercase tracking-wide">{tr('calendar.allDay')}</div>
                <div className="text-sm font-semibold">{e.title ?? '—'}</div>
                {e.assignee_id && memberById.get(e.assignee_id) && (
                  <div className="mt-1 flex items-center gap-1.5 text-xs">
                    <Avatar name={memberById.get(e.assignee_id)!.display_name} color={memberById.get(e.assignee_id)!.color} size={14} />
                    {memberById.get(e.assignee_id)!.display_name}
                  </div>
                )}
              </div>
            ))}

            {/* Timed events */}
            {mobileDayTimed.length === 0 && mobileDayAllDay.length === 0 && (
              <p className="py-8 text-center text-sm text-muted">{tr('calendar.noEventsThisDay')}</p>
            )}
            {mobileDayTimed.map(span => {
              const e = span.occurrence;
              const member = e.assignee_id ? memberById.get(e.assignee_id) : null;
              return (
                <div key={e.occurrenceKey} data-calendar-day={span.day} data-occurrence-key={e.occurrenceKey} data-calendar-start={span.actualStartsAt} data-calendar-end={span.actualEndsAt} onClick={() => setSelected(e)} onKeyDown={(ev) => openOnKey(ev, e)} role="button" tabIndex={0} className={cn('focus-ring cursor-pointer rounded-lg border p-3 transition hover:shadow-md', CATEGORY_COLORS[e.category ?? 'other'] ?? CATEGORY_COLORS.other)}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold">
                      {fmtTime(span.actualStartsAt)}
                      {` – ${fmtTime(span.actualEndsAt)}`}
                    </span>
                    {member && <Avatar name={member.display_name} color={member.color} size={18} />}
                  </div>
                  <div className="mt-1 text-sm font-semibold">{e.title ?? '—'}</div>
                  {member && <div className="mt-0.5 text-xs">{member.display_name}</div>}
                  {e.location && (
                    <div className="mt-1 flex items-center gap-1 text-xs"><MapPin className="h-3 w-3" />{e.location}</div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* ===== DESKTOP GRID (md+) ===== */}
        <div className="hidden min-h-0 flex-1 flex-col overflow-hidden md:flex">
          {view === 'month' ? (
            <MonthGrid gridDays={monthGridDays} monthAnchor={monthAnchor} eventsByDay={eventsByDay} todayStr={todayStr} onSelect={setSelected} />
          ) : (
            <>
              {/* Day headers */}
              <div className="flex flex-shrink-0 border-b border-border">
                <div className="w-14 flex-shrink-0" />
                {gridCols.map((col) => (
                  <div key={col.key} className="flex flex-1 flex-col items-center border-l border-border py-2">
                    {col.member ? (
                      <div className="flex flex-col items-center gap-0.5">
                        <Avatar name={col.member.name} color={col.member.color} size={22} />
                        <span className="max-w-[8rem] truncate text-[11px] font-semibold text-fg">{col.member.name}</span>
                      </div>
                    ) : (
                      <>
                        <span className={cn('text-[10px] font-semibold uppercase tracking-wide', col.isToday ? 'text-brand-text' : 'text-muted')}>
                          {fmtDate(clock.wallKey(col.date), 'EEE')}
                        </span>
                        <span className={cn('flex h-7 w-7 items-center justify-center rounded-full text-sm font-bold', col.isToday ? 'bg-brand text-white' : 'text-fg')}>
                          {wallParts(col.date).day}
                        </span>
                      </>
                    )}
                    {/* All-day events */}
                    <div className="mt-1 w-full space-y-0.5 px-1">
                      {col.allDay.map(e => (
                        <div key={e.occurrenceKey} data-calendar-day={wallKey(col.date)} data-occurrence-key={e.occurrenceKey} onClick={() => setSelected(e)} onKeyDown={(ev) => openOnKey(ev, e)} role="button" tabIndex={0} className={cn('focus-ring cursor-pointer truncate rounded px-1.5 py-0.5 text-[10px] font-medium border', CATEGORY_COLORS[e.category ?? 'other'] ?? CATEGORY_COLORS.other)}>
                          {e.title ?? '—'}
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>

              {/* Scrollable time grid */}
              <div ref={gridRef} className="flex min-h-0 flex-1 overflow-y-auto">
                {/* Each column labels its own clock: DST dates can differ. */}
                <div className="w-14 flex-shrink-0" aria-hidden="true" />

                {/* Day columns */}
                {gridCols.map((col) => {
                  const dayEvents = col.timed;
                  const timeline = calendarDisplayDay(wallKey(col.date),clock.timeZone);
                  const nowTop = timeline.minutes > 0 ? (Date.now()-timeline.start)/(timeline.end-timeline.start)*24*HOUR_HEIGHT : -1;
                  return (
                    <div key={col.key} className="relative flex-1 border-l border-border" style={{ minHeight: HOURS.length * HOUR_HEIGHT }}>
                      {/* Hour lines */}
                      {dayTicks(wallKey(col.date),clock,locale.code).map(tick => (
                        <div key={tick.at} style={{ top: tick.top }} className="absolute left-0 right-0 border-t border-border/40">
                          <span className="text-[9px] text-muted">{tick.label}</span>
                        </div>
                      ))}

                      {/* Current time line */}
                      {col.isToday && nowTop >= 0 && nowTop <= HOURS.length * HOUR_HEIGHT && (
                        <div style={{ top: nowTop }} className="absolute left-0 right-0 z-20 flex items-center">
                          <div className="h-2 w-2 rounded-full bg-brand" />
                          <div className="h-px flex-1 bg-brand" />
                        </div>
                      )}

                      {/* Events */}
                      {dayEvents.map(span => {
                        const e = span.occurrence;
                        const {top,height} = spanGeometry(span);
                        const member = e.assignee_id ? memberById.get(e.assignee_id) : null;
                        if (top < 0 || top > HOURS.length * HOUR_HEIGHT) return null;
                        return (
                          <div key={span.segmentKey} data-calendar-day={span.day} data-occurrence-key={e.occurrenceKey} data-calendar-start={span.actualStartsAt} data-calendar-end={span.actualEndsAt} style={{ top, height, left: 2, right: 2 }} onClick={() => setSelected(e)} onKeyDown={(ev) => openOnKey(ev, e)} role="button" tabIndex={0}
                            className={cn('focus-ring absolute z-10 overflow-hidden rounded-md border p-1.5 text-[10px] cursor-pointer hover:shadow-md transition', CATEGORY_COLORS[e.category ?? 'other'] ?? CATEGORY_COLORS.other)}
                            title={e.title ?? ''}>
                            <div className="flex items-start justify-between gap-1">
                              <span className="font-semibold leading-tight truncate">{fmtTime(span.actualStartsAt)}</span>
                              {height > 30 && member && <Avatar name={member.display_name} color={member.color} size={14} />}
                            </div>
                            {height > 24 && <div className="mt-0.5 truncate font-medium leading-tight">{e.title ?? '—'}</div>}
                            {height > 42 && member && <div className="mt-0.5 truncate text-[9px]">{member.display_name}</div>}
                            {height > 54 && e.location && (
                              <div className="mt-0.5 flex items-center gap-0.5 text-[9px]"><MapPin className="h-2 w-2" />{e.location}</div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>

        </>}
        {/* ===== Sync & Connect footer ===== */}
        <div className="flex-shrink-0 border-t border-border px-4 py-3 sm:px-6">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs">
            <div className="min-w-0">
              <div className="font-semibold">{tr('calendar.syncAmpConnect')}</div>
              <div className="text-muted">
                {gcalConnected ? 'Your calendar is connected and up to date.' : 'Connect a calendar to keep everything in sync.'}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <GoogleGlyph size={15} />
              <div className="leading-tight">
                <div className="font-medium">{tr('calendar.googleCalendar')}</div>
                <div className={cn('text-[11px]', gcalConnected ? 'text-green-400' : 'text-muted')}>{gcalConnected ? 'Connected' : 'Not connected'}</div>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <RefreshCw className="h-4 w-4 text-brand-text" />
              <div className="leading-tight">
                <div className="font-medium">{tr('calendar.familySync')}</div>
                <div className="text-[11px] text-green-400">{tr('calendar.upToDate')}</div>
              </div>
            </div>
            <a href="/dashboard/sync" className="ml-auto font-medium text-brand-text hover:underline">{tr('calendar.manageConnections')}</a>
          </div>
        </div>

        {/* Busy-week heat map (last 8 weeks) */}
        <div className="mt-4">
          <BusynessHeatmap familyId={familyId} />
        </div>
      </div>

      {/* Right sidebar */}
      <div className="module-sidebar hidden lg:flex lg:flex-col gap-4">
        <div className="sidebar-card">
          <MiniCalendar current={days[mobileDayIndex]} onSelect={(d) => {
            const offset = weeksBetween(weekStart(clock.wallNow(), 0), wallWeekStart(d));
            setWeekOffset(offset);
            setMobileDayIndex((wallParts(d).weekday + 6) % 7);
          }} />
        </div>

        <div className="sidebar-card">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-semibold text-muted uppercase tracking-wide">{tr('calendar.upcoming')}</span>
            <button onClick={() => setView('month')} className="text-[10px] font-medium text-brand-text hover:underline">{tr('calendar.viewAll')}</button>
          </div>
          {upcomingError ? <ErrorState message={upcomingError} onRetry={upcomingQuery.refresh} /> : upcomingQuery.loading ? <SkeletonList /> : upcomingByDay.length === 0 ? (
            <p className="text-xs text-muted">{tr('calendar.nothingComingUp')}</p>
          ) : upcomingByDay.map(([day, events]) => {
            const isToday2 = day === todayStr;
            const isTomorrow = day === wallKey(clock.addDays(familyToday, 1));
            const label = isToday2 ? 'Today' : isTomorrow ? 'Tomorrow' : fmtDate(day, 'EEE, MMM d');
            return (
              <div key={day} className="mb-3">
                <div className="mb-1 text-[10px] font-semibold text-muted">
                  {label} &bull; {fmtDate(day, 'MMM d')}
                </div>
                {events.map(span => {
                  const e = span.occurrence;
                  return (
                  <div key={span.segmentKey} data-calendar-sidebar-day={span.day} data-calendar-sidebar-start={span.actualStartsAt} onClick={() => setSelected(e,'upcoming')} onKeyDown={(ev) => openOnKey(ev, e,'upcoming')} role="button" tabIndex={0} className="focus-ring mb-1 flex cursor-pointer items-start gap-2 rounded-lg p-1.5 hover:bg-elevated transition">
                    <div className={cn('mt-1 h-1.5 w-1.5 flex-shrink-0 rounded-full', CATEGORY_DOT[e.category ?? 'other'] ?? 'bg-muted')} />
                    <div className="min-w-0">
                      {!e.all_day && (
                        <div className="text-[10px] font-semibold text-muted">
                          {fmtTime(span.actualStartsAt)}
                        </div>
                      )}
                      <div className="truncate text-xs font-medium">{e.title ?? '—'}</div>
                      {e.assignee_id && memberById.get(e.assignee_id) && (
                        <div className="text-[10px] text-muted">{memberById.get(e.assignee_id)!.display_name}</div>
                      )}
                    </div>
                  </div>
                  );
                })}
              </div>
            );
          })}
        </div>

        {/* Calendars — per-member visibility toggles */}
        <div className="sidebar-card">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-semibold text-muted uppercase tracking-wide">{tr('calendar.calendars')}</span>
            <a href="/dashboard/settings#members" className="text-[10px] font-medium text-brand-text hover:underline">{tr('calendar.manage')}</a>
          </div>
          {/* Side-by-side per-member day view */}
          <label className="mb-1.5 flex cursor-pointer items-center gap-2 rounded-lg border border-border px-2 py-1.5 transition hover:bg-elevated">
            <input type="checkbox" checked={splitByMember} onChange={(e) => setSplitByMember(e.target.checked)}
              className="h-4 w-4 shrink-0 accent-brand" />
            <span className="flex-1 text-xs font-medium">{tr('calendar.sideBySideView')}</span>
            <Columns className="h-3.5 w-3.5 text-muted" />
          </label>
          {splitByMember && (
            <p className="mb-1.5 px-1 text-[10px] leading-4 text-muted">
              {tr('calendar.eachVisibleMemberGetsAColumn')} {fmtDate(mobileDayStr, 'EEEE, MMM d')}{tr('calendar.toggleMembersBelowToShowOr')}
            </p>
          )}
          <div className="max-h-64 space-y-0.5 overflow-y-auto pr-1">
            {calendarRows.map((row) => {
              const visible = !hiddenMembers.has(row.key);
              return (
                <button key={row.key} onClick={() => toggleMember(row.key)}
                  className="flex w-full items-center gap-2 rounded-lg px-1.5 py-1.5 text-left transition hover:bg-elevated">
                  <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: row.color ?? 'var(--brand, #7c5cff)' }} />
                  <span className={cn('flex-1 truncate text-xs', !visible && 'text-muted line-through')}>{row.label}</span>
                  {visible ? <Eye className="h-3.5 w-3.5 text-muted" /> : <EyeOff className="h-3.5 w-3.5 text-muted/60" />}
                </button>
              );
            })}
          </div>
        </div>

        {/* Show — category visibility toggles */}
        <div className="sidebar-card">
          <div className="mb-2 text-xs font-semibold text-muted uppercase tracking-wide">{tr('calendar.show')}</div>
          <div className="space-y-0.5">
            {SHOW_TOGGLES.map((t) => {
              const visible = !hiddenCategories.has(t.key);
              return (
                <label key={t.key} className="flex cursor-pointer items-center gap-2 rounded-lg px-1.5 py-1.5 transition hover:bg-elevated">
                  <input type="checkbox" checked={visible} onChange={() => toggleCategory(t.key)}
                    className="h-4 w-4 shrink-0 accent-brand" />
                  <span className="flex-1 text-xs">{tr(t.labelKey)}</span>
                  <span aria-hidden>{t.emoji}</span>
                </label>
              );
            })}
          </div>
        </div>

        {/* Routines — detected + saved recurring-routine templates */}
        <RoutinesPanel events={(gridError?[]:data).flatMap(event => event.kind === 'native' && !event.readOnly ? [event.event] : [])} weekStartMonday={monday} timeZone={clock.timeZone} onApplied={refresh} />

        {/* Share Calendar */}
        <div className="sidebar-card">
          <div className="mb-1 text-xs font-semibold text-muted uppercase tracking-wide">{tr('calendar.shareCalendar')}</div>
          <p className="mb-2 text-xs text-muted">{tr('calendar.keepEveryoneInTheLoop')}</p>
          <a href="/dashboard/settings#members" className="flex items-center gap-2 text-xs font-medium text-brand-text hover:underline">
            <Users className="h-4 w-4" /> {tr('calendar.invitePeople')}
          </a>
        </div>
      </div>

      {open && openScope && <NewEventModal key={openScope.instance} onClose={closeDraft} onSaved={() => { if(closeDraft())void refresh(); }} />}
      {editing && editor && <NewEventModal key={editor.instance} existing={editing} onClose={closeEditor} onSaved={() => { if(closeEditor())void refresh(); }} />}
      {findOpen && findScope && <FindTimeModal key={findScope.instance} members={members} selfMemberId={selfMember?.id ?? null} onClose={closeFind} onScheduled={() => { if(closeFind())void refresh(); }} />}
      {selected && (
        <CalendarOccurrenceDetailModal
          occurrence={selected} members={members} selfMemberId={selfMember?.id ?? null} familyId={familyId}
          onClose={closeSelection}
          onEdit={() => {
            if(currentActionScope.current!==actionScope)return;
            const current = selection ? selectableRows.current[selection.origin].find(row=>row.occurrenceKey===selection.key) : null;
            // The STORED row, never the clicked occurrence: `current.event` carries
            // this week's clock, and saving it moved the whole series' start here,
            // so every earlier week vanished. A series edit is a series edit.
            const stored = current?.kind==='native' ? current.seriesRow : undefined;
            if(current?.kind==='native' && !current.readOnly && stored && closeSelection())setEditing(stored);
          }}
          onDeleted={() => { if(closeSelection())void currentRefresh.current(); }}
        />
      )}
    </div>
  );
}

function NewEventModal({ existing, onClose, onSaved }: {
  existing?: NativeEvent | null; onClose: () => void; onSaved: () => void;
}) {
  const tr = useTranslations();
  // The box reads and writes the FAMILY's wall clock, both ends in one zone, so
  // the time typed is the time the grid shows (TIME-003).
  const { timeZone } = useFamilyClock();
  const { error: toastError } = useToast();
  const [loading, setLoading] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  // One id for this composition, held across every retry of it. The modal
  // unmounts on save and on close, so the next Add Event mints a new one and two
  // deliberately identical events both get created; a Save pressed again after a
  // response that never arrived reuses this one and gets the first event back.
  //
  // Deliberately NOT reset when a save fails. The failure a parent retries is
  // usually a lost response, not a rejected write, and re-minting on failure is
  // exactly what turns that retry into the duplicate this is here to prevent.
  // The one failure that does re-mint is `already_saved` (below): the server
  // has said an earlier Save landed, so this composition is over.
  const submissionId = useRef('');
  if (!submissionId.current) submissionId.current = newSubmissionId();
  // Editing an all-day row shows dates, not wall clocks (see onSubmit).
  const allDay = existing?.all_day === true;
  const series = !!existing?.recurrence && existing.recurrence !== 'none';

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    // An all-day row is a DATE, stored as that date's UTC midnight with an
    // exclusive end (lib/calendar/day.ts). Its boxes are dates, the end box the
    // LAST day, and they become those labels here, before anything reads them
    // as a clock: a timed box showed Oct 24 as "Oct 23, 20:00" in New York,
    // and a date typed into it landed a day late. `fromLocalInput` passes an
    // absolute label through untouched.
    const input = {
      title: String(form.get('title') ?? ''),
      category: String(form.get('category') ?? 'general'),
      starts_at: allDay ? allDayStartLabel(form.get('starts_at')) : String(form.get('starts_at') ?? ''),
      ends_at: (allDay ? allDayEndLabel(form.get('ends_at')) : String(form.get('ends_at') ?? '')) || undefined,
      location: String(form.get('location') ?? '') || undefined,
      description: String(form.get('description') ?? '') || undefined,
    };
    const parsed = eventSchema.safeParse(input);
    if (!parsed.success) { setErrors(fieldErrors(parsed.error)); return; }
    // The boxes hold naive wall clocks on the FAMILY's clock. `fromLocalInput`
    // resolves them on the same clock the prefill above rendered them with, so
    // Save on an untouched form stores the instants it opened with instead of
    // re-applying this reader's offset. Compare those instants: `new Date()` on
    // the naive text would read it on the device's clock, where a time the
    // device skips (its own DST gap) moves (#688 comment 5922125002).
    // `eventSchema` already rejected a blank start, so the `?? ''` is for the
    // type and cannot fire.
    const startsAt = fromLocalInput(parsed.data.starts_at, timeZone, existing?.starts_at) ?? '';
    const endsAt = fromLocalInput(parsed.data.ends_at, timeZone, existing?.ends_at) ?? null;
    // End must be after start when both are provided.
    if (endsAt && new Date(endsAt) <= new Date(startsAt)) {
      setErrors({ ends_at: tr('calendarModule.endAfterStart') });
      return;
    }
    setErrors({});
    setLoading(true);
    try {
      const recurrence = String(form.get('recurrence') ?? 'none');
      const fields = {
        title: parsed.data.title,
        startsAt,
        endsAt,
        ...(allDay ? { allDay: true } : {}),
        category: parsed.data.category,
        location: parsed.data.location ?? null,
        description: parsed.data.description ?? null,
        recurrence,
      };
      // No family_id and no created_by: the action reads both from the session,
      // so this component can no longer name the household it writes into.
      // An edit carries the row as it was OPENED, so a Save from a modal that
      // another member's change has overtaken is refused instead of writing
      // this older copy of every field back over theirs.
      const result = existing
        ? await updateCalendarEventAction(existing.id, fields, {
          startsAt: existing.starts_at, endsAt: existing.ends_at, allDay: existing.all_day, updatedAt: existing.updated_at,
        })
        : await createCalendarEventAction({ ...fields, submissionId: submissionId.current });
      if (!result.ok) {
        // `already_saved`: an earlier Save of this modal landed as the event the
        // message names, and it no longer matches these fields. That save is
        // settled; a further Save is a new event, which the message offers.
        if (submissionSettled(result)) submissionId.current = newSubmissionId();
        toastError(result.error);
        return;
      }
      onSaved();
    } catch (err) {
      toastError(describeDbError(err));
    } finally {
      setLoading(false);
    }
  }

  return (
    <Modal open title={existing ? tr('dialogTitle.editEvent') : tr('dialogTitle.addEvent')} onClose={onClose}>
      <form onSubmit={onSubmit} className="space-y-4">
        {series && <p className="rounded-lg border border-border bg-surface/40 px-3 py-2 text-xs text-muted">{tr('calendarModule.editingWholeSeries')}</p>}
        <Field label={tr('calendar.title')} error={errors.title} required>
          {(id) => <Input id={id} name="title" autoFocus placeholder={tr('calendar.teamDinner')} defaultValue={existing?.title ?? ''} />}
        </Field>
        <Field label={tr('calendar.category')}>
          {(id) => (
            <Select id={id} name="category" defaultValue={existing?.category ?? 'general'}>
              {['general','school','sports','appointment','birthday','holiday','other'].map(c => (
                <option key={c} value={c}>{c.charAt(0).toUpperCase() + c.slice(1)}</option>
              ))}
            </Select>
          )}
        </Field>
        <div className="grid grid-cols-2 gap-3">
          {allDay && existing ? (
            // Dates for an all-day row. The stored end is exclusive; the end box
            // shows the last day.
            <>
              <Field label={tr('calendar.starts')} error={errors.starts_at} required>
                {(id) => <Input id={id} name="starts_at" type="date" defaultValue={allDayDate(existing.starts_at)} />}
              </Field>
              <Field label={tr('calendar.ends')} error={errors.ends_at}>
                {(id) => <Input id={id} name="ends_at" type="date" defaultValue={existing.ends_at ? addDateDays(allDayDate(existing.ends_at), -1) : ''} />}
              </Field>
            </>
          ) : (
            <>
              <Field label={tr('calendar.starts')} error={errors.starts_at} required>
                {(id) => <Input id={id} name="starts_at" type="datetime-local" defaultValue={toLocalInput(existing?.starts_at ?? null, timeZone)} />}
              </Field>
              <Field label={tr('calendar.ends')} error={errors.ends_at}>
                {(id) => <Input id={id} name="ends_at" type="datetime-local" defaultValue={toLocalInput(existing?.ends_at ?? null, timeZone)} />}
              </Field>
            </>
          )}
        </div>
        <Field label={tr('calendar.location')}>
          {(id) => <Input id={id} name="location" placeholder={tr('calendar.homeSchool')} defaultValue={existing?.location ?? ''} />}
        </Field>
        <Field label={tr('calendar.repeat')}>
          {(id) => (
            <Select id={id} name="recurrence" defaultValue={existing?.recurrence ?? 'none'}>
              <option value="none">{tr('calendar.noRepeat')}</option>
              <option value="daily">{tr('calendar.everyDay')}</option>
              <option value="weekly">{tr('calendar.everyWeek')}</option>
              <option value="monthly">{tr('calendar.everyMonth')}</option>
              <option value="yearly">{tr('calendar.everyYear')}</option>
            </Select>
          )}
        </Field>
        <Field label={tr('calendar.notes')}>
          {(id) => <Textarea id={id} name="description" placeholder={tr('calendar.optionalDetails')} defaultValue={existing?.description ?? ''} />}
        </Field>
        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="outline" size="sm" onClick={onClose}>{tr('calendar.cancel')}</Button>
          <Button type="submit" size="sm" loading={loading}>
            {loading ? 'Saving...' : existing ? 'Save Changes' : 'Add Event'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/** A date box value as the UTC-midnight label an all-day row stores; '' when it is not a real date. */
function allDayStartLabel(value: FormDataEntryValue | null): string {
  const day = String(value ?? '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && addDateDays(day, 0) === day ? `${day}T00:00:00Z` : '';
}

/** The last-day box as the row's EXCLUSIVE end label (the day after it); '' for none. */
function allDayEndLabel(value: FormDataEntryValue | null): string {
  const day = String(value ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || addDateDays(day, 0) !== day) return '';
  return `${addDateDays(day, 1)}T00:00:00Z`;
}
