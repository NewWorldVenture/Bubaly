'use client';

import { Component, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import {
  Calendar, CheckCircle2, ShoppingCart, UtensilsCrossed, Cake, Bell, StickyNote,
  Users, CloudSun, Clock, Sparkles, Pencil, Plus, Trash2, ArrowUp, ArrowDown, Check, X,
  Maximize2, Minimize2, Settings2, Sun, Moon, ArrowRight, Timer as TimerIcon, MonitorCog,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { describeDbError } from '@/lib/supabase/errors';
import { useToast } from '@/components/ui/toast';
import { Avatar } from '@/components/ui/avatar';
import { cn } from '@/lib/utils/cn';
import { calendarConsumerKey, type CalendarConsumerEvent } from '@/lib/calendar/consumer-spans';
import { displayTimezone } from '@/lib/display/calendar';
import {
  ambientTheme, greeting, dayPart, nowAndNext, countdownLabel as countdownLabelIn, normalizeSettings, buildHints,
  DEFAULT_DISPLAY_SETTINGS, THEME_OPTIONS, IDLE_OPTIONS,
  type DisplaySettings, type ThemeChoice,
} from '@/lib/display/ambient';
import { DEFAULT_TILES, resolveTiles, tileListLimit, SERVICE_WIDGET, type Tile, type TileSize, type WidgetKey } from '@/lib/display/tiles';
import { ALL_SERVICES_CATALOG, ALL_SERVICES_BY_HREF } from '@/lib/constants/navigation';
import { recipeImage, mealImage, AMBIENT_FALLBACK_PHOTOS } from '@/lib/display/imagery';
import { AskTile } from './ask-tile';
import { HandledTodayTile, type HandledToday } from './handled-today-tile';
import { DisplaySetupCard } from './setup-card';
import { useWakeLock } from './use-wake-lock';
import { AmbientClock } from './ambient-clock';
import { DisplayWeatherProvider, WeatherChip, WeatherTile } from './display-weather';
import { KitchenTimers } from './kitchen-timers';
import { PhotoFrame } from './photo-frame';
import { useFamilyMediaUrls } from '@/lib/storage/use-family-media';
import { HintsTicker } from './hints-ticker';
import { useLocale, useTranslations } from '@/components/i18n/locale-provider';
import { useFormat } from '@/components/i18n/use-format';
import { WidgetBoundary } from '@/components/ui/widget-boundary';

const KIOSK_FALLBACK = (
  <div className="flex h-full min-h-[60px] items-center justify-center text-center text-white/70">
    <p className="text-sm">—</p>
  </div>
);

// ── Types ────────────────────────────────────────────────────────────────────
type Ev = CalendarConsumerEvent & { id?: string; displayStartsAt?: string; displayEndsAt?: string; displayDay?: string };
type FeaturedItem = { name: string; category: string | null; imageUrl: string | null };

export type DisplayData = {
  familyName: string;
  timezone?: string;
  dayKey?: string;
  timezoneFallback?: boolean;
  loadStatus?: {
    events: 'ok' | 'error'; upcoming: 'ok' | 'error'; monthEvents: 'ok' | 'error'; reminders: 'ok' | 'error';
    // Optional so a payload from before these were reported still renders;
    // the page always sets them now.
    meals?: 'ok' | 'error'; grocery?: 'ok' | 'error'; chores?: 'ok' | 'error';
    /** The members read (the members AND birthdays tiles) and the notes read. */
    members?: 'ok' | 'error'; notes?: 'ok' | 'error';
  };
  members: { id: string; display_name: string; color: string | null; role: string }[];
  events: Ev[];
  upcoming: Ev[];
  chores: { id: string; status: string; member_id: string; title: string }[];
  meals: { type: string; name: string }[];
  grocery: { items: { id: string; name: string }[]; count: number };
  reminders: { id: string; title: string; remind_at: string }[];
  birthdays: { name: string; date: string }[];
  notes: { id: string; title: string | null; body: string }[];
  featured: FeaturedItem[];
  photos: string[];
  calendar: { year: number; month: number; today: number; eventDays: number[] };
  /**
   * What Bubaly finished today, read server-side and failing CLOSED
   * ({ status: 'error' }). Optional because a caller that never asked for it is
   * a different thing from a read that came back empty — and the tile renders
   * the error state for BOTH rather than inventing a zero.
   */
  handled?: HandledToday;
};

// The tile model + layout normalization live in lib/display/tiles (pure,
// tested) — the stored layout is untrusted jsonb and MUST be resolved through
// resolveTiles before render (a malformed element crashes SSR, where widget
// boundaries can't catch). Re-exported here for existing importers.
export { DEFAULT_TILES, resolveTiles } from '@/lib/display/tiles';
export type { Tile, WidgetKey } from '@/lib/display/tiles';

// `labelKey` is the catalogue key for the tile's header and its entry in the
// editor's dropdown. The older widgets still carry their English `label` and
// are translated elsewhere; every widget added from here on names a key.
export const WIDGETS: { key: WidgetKey; label: string; labelKey?: string; icon: typeof Calendar }[] = [
  { key: 'featured', label: 'Featured', icon: Sparkles },
  { key: 'timers', label: 'Kitchen Timers', icon: TimerIcon },
  { key: 'schedule', label: "Today's Schedule", icon: Calendar },
  { key: 'upcoming', label: 'Upcoming Events', icon: Calendar },
  { key: 'calendar', label: 'Month Calendar', icon: Calendar },
  { key: 'weather', label: 'Weather', icon: CloudSun },
  { key: 'clock', label: 'Clock', icon: Clock },
  { key: 'chores', label: 'Chores', icon: CheckCircle2 },
  { key: 'meals', label: 'Meals', icon: UtensilsCrossed },
  { key: 'grocery', label: 'Grocery List', icon: ShoppingCart },
  { key: 'members', label: 'Family Members', icon: Users },
  { key: 'reminders', label: 'Reminders', icon: Bell },
  { key: 'birthdays', label: 'Birthdays', icon: Cake },
  { key: 'notes', label: 'Notes', icon: StickyNote },
  { key: 'ask', label: 'Ask Bubaly', labelKey: 'displayGrid.widgetAsk', icon: Sparkles },
  { key: 'handled_today', label: 'Handled today', labelKey: 'displayGrid.widgetHandledToday', icon: CheckCircle2 },
];

/** A widget's name in the reader's language, falling back to its English label. */
function useWidgetLabel(): (k: WidgetKey) => string {
  const tr = useTranslations();
  return (k) => {
    const widget = WIDGETS.find((w) => w.key === k);
    return widget?.labelKey ? tr(widget.labelKey) : widget?.label ?? k;
  };
}

const SIZES: { key: TileSize; label: string; cls: string }[] = [
  { key: 'sm', label: 'Small', cls: 'lg:col-span-2 lg:row-span-1' },
  { key: 'md', label: 'Medium', cls: 'lg:col-span-2 lg:row-span-2' },
  { key: 'lg', label: 'Large', cls: 'lg:col-span-3 lg:row-span-2' },
  { key: 'wide', label: 'Wide', cls: 'lg:col-span-4 lg:row-span-1' },
  { key: 'hero', label: 'Hero', cls: 'lg:col-span-4 lg:row-span-3' },
];
const sizeClass = (s: TileSize) => SIZES.find((x) => x.key === s)?.cls ?? SIZES[0].cls;

const MEAL_EMOJIS: Record<string, string> = { breakfast: '🍳', lunch: '🥗', dinner: '🍽️', snack: '🍎' };
const uid = () => Math.random().toString(36).slice(2, 9);

/** First name from a possibly-null display_name — a null column value once
 *  crashed the whole kiosk via `.split` on null. Never throws. */
const firstName = (name: string | null | undefined) => (name ?? '').trim().split(/\s+/)[0] || 'Member';

// ── Rotating featured hero ───────────────────────────────────────────────────
function FeaturedWidget({ list, familyName }: { list: FeaturedItem[]; familyName: string }) {
  const [i, setI] = useState(0);
  useEffect(() => {
    if (list.length < 2) return;
    const t = setInterval(() => setI((v) => (v + 1) % list.length), 12_000);
    return () => clearInterval(t);
  }, [list.length]);
  const fr = list[i] ?? null;
  // Always photographic: each recipe gets its own photo or a curated dish photo
  // matched by name/category; the empty welcome state gets a warm home scene.
  const photos = list.length
    ? list.map((item) => recipeImage(item.name, item.category, item.imageUrl))
    : [AMBIENT_FALLBACK_PHOTOS[0]];
  const active = fr ? i % photos.length : 0;
  return (
    <div className="relative -m-5 flex h-[calc(100%+2.5rem)] flex-col justify-end overflow-hidden rounded-[2rem] p-6">
      {/* Stacked crossfade so rotating recipes blend instead of snapping */}
      {photos.map((url, idx) => (
        // eslint-disable-next-line @next/next/no-img-element
        <img key={idx} src={url} alt="" aria-hidden
          className="absolute inset-0 h-full w-full object-cover transition-opacity duration-1000"
          style={{ opacity: idx === active ? 1 : 0 }} />
      ))}
      <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/25 to-transparent" />
      <div className="relative">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-white/70">{fr ? 'Featured Recipe' : 'Welcome home'}</p>
        <p className="mt-1 text-4xl font-black leading-tight text-white lg:text-5xl">{fr?.name ?? familyName}</p>
        {fr?.category && <p className="mt-1 text-sm capitalize text-white/70">{fr.category}</p>}
      </div>
      {list.length > 1 && (
        <div className="absolute right-5 top-5 flex gap-1.5">
          {list.map((_, idx) => (
            <span key={idx} className={cn('h-1.5 rounded-full transition-all', idx === i ? 'w-5 bg-white' : 'w-1.5 bg-white/40')} />
          ))}
        </div>
      )}
    </div>
  );
}

// ── Widget bodies ─────────────────────────────────────────────────────────────
// `size` makes every widget DYNAMIC to the tile it's in: a compact tile shows a
// condensed layout / fewer rows (so it never clips), a taller tile shows more.
// ── Service launcher tile — ANY app feature can live on the display ──────────
function ServiceTile({ href }: { href: string }) {
  const tr = useTranslations();
  const item = ALL_SERVICES_BY_HREF.get(href);
  const Icon = item?.icon ?? Sparkles;
  const label = item?.label
    ?? (href.split('/').filter(Boolean).pop() ?? 'Open')
      .replace(/[-_]/g, ' ')
      .replace(/\b\w/g, (c) => c.toUpperCase());
  return (
    <Link
      href={href}
      className="group flex h-full min-h-0 flex-col items-center justify-center gap-2 text-center transition hover:bg-white/5"
    >
      <span className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-white/20 to-white/5 ring-1 ring-white/15 transition group-hover:scale-105">
        <Icon className="h-7 w-7 text-white" />
      </span>
      <span className="max-w-full truncate px-2 text-sm font-bold text-white">{label}</span>
      <span className="inline-flex items-center gap-1 text-[11px] text-white/70 transition group-hover:text-white/70">
        {tr('displayGrid.open')} <ArrowRight className="h-3 w-3" />
      </span>
    </Link>
  );
}

function displayTime(value: string, timezone: string, locale: string, clock24: boolean): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return date.toLocaleTimeString(locale, { timeZone: timezone, hour: 'numeric', minute: '2-digit', hour12: !clock24 });
}

function Unavailable({ text }: { text: string }) {
  return <p role="status" className="text-sm text-amber-200">{text}</p>;
}

function WidgetBody({ widget, size, data, memberById, now, settings }: {
  widget: WidgetKey; size: TileSize; data: DisplayData; memberById: Map<string, DisplayData['members'][number]>; now: Date; settings: DisplaySettings;
}) {
  const tr = useTranslations();
  const locale = useLocale().code;
  const timezone = displayTimezone(data.timezone).timezone;
  // The Now/Next countdown follows the reader: the clock and weekday from the
  // locale, "Now" and "in N min" from the catalogue.
  const countdownLabel = (iso: string, at: Date, tz: string) => countdownLabelIn(iso, at, tz, locale, tr);
  switch (widget) {
    case 'clock': return <AmbientClock clock24={settings.clock24} seconds={settings.seconds} timezone={timezone} />;
    case 'weather': return <WeatherTile size={size} />;
    case 'timers': return <KitchenTimers />;
    case 'featured': return <FeaturedWidget list={data.featured} familyName={data.familyName} />;
    // Ask goes through the shared component: same POST /api/ai/requests, same
    // mic, same approval spine — the wall files a request, it never acts.
    case 'ask': return <AskTile />;
    // Fails closed on a failed read; never a reassuring zero (see the tile).
    case 'handled_today': return <HandledTodayTile handled={data.handled} />;

    case 'schedule': {
      if (data.loadStatus?.events === 'error') return <Unavailable text={tr('displayGrid.scheduleUnavailable')} />;
      const { current, next } = nowAndNext(data.events, now);
      return data.events.length ? (
        <ul className="space-y-2.5">
          {data.events.slice(0, tileListLimit(size, 4)).map((e) => {
            const who = e.assignee_id ? memberById.get(e.assignee_id) : undefined;
            const isNow = current !== null && calendarConsumerKey(current) === calendarConsumerKey(e);
            const isNext = next !== null && calendarConsumerKey(next) === calendarConsumerKey(e);
            return (
              <li key={calendarConsumerKey(e)} className={cn('flex items-center gap-3 rounded-xl px-2 py-1.5', isNow && 'bg-white/10')}>
                <span className={cn('w-16 shrink-0 text-sm font-bold tabular-nums', isNow ? 'text-emerald-200' : 'text-violet-300')}>
                  {e.all_day ? 'All day' : displayTime(e.displayStartsAt??e.starts_at, timezone, locale, settings.clock24)}
                </span>
                <span className="min-w-0 flex-1 truncate font-medium text-white">{e.title}</span>
                {isNow && <span className="shrink-0 rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold uppercase text-emerald-100">Now</span>}
                {isNext && !isNow && <span className="shrink-0 text-[11px] text-white/70">{countdownLabel(e.starts_at, now, timezone)}</span>}
                {who && <Avatar name={who.display_name} color={who.color} size={24} />}
              </li>
            );
          })}
        </ul>
      ) : <Empty icon={Calendar} text={tr('displayGrid.nothingScheduledToday')} />;
    }

    case 'upcoming':
      if (data.loadStatus?.upcoming === 'error') return <Unavailable text={tr('displayGrid.upcomingUnavailable')} />;
      return data.upcoming.length ? (
        <ul className="space-y-2">
          {data.upcoming.slice(0, tileListLimit(size, 4)).map((e) => (
            <li key={calendarConsumerKey(e)} className="flex items-center gap-3 text-sm">
              <span className="w-24 shrink-0 text-white/70">{new Date(e.all_day && e.displayDay ? `${e.displayDay}T00:00:00Z` : e.displayStartsAt??e.starts_at).toLocaleDateString(locale, { month: 'short', day: 'numeric', timeZone: e.all_day ? 'UTC' : timezone })}</span>
              <span className="min-w-0 flex-1 truncate font-medium text-white">{e.title}</span>
            </li>
          ))}
        </ul>
      ) : <Empty icon={Calendar} text={tr('displayGrid.noUpcomingEvents')} />;

    case 'calendar': return <>
      {data.loadStatus?.monthEvents === 'error' && <Unavailable text={tr('displayGrid.calendarUnavailable')} />}
      <MonthCalendar cal={data.loadStatus?.monthEvents === 'error' ? { ...data.calendar, eventDays: [] } : data.calendar} />
    </>;

    case 'chores':
      if (data.loadStatus?.chores === 'error') return <Unavailable text={tr('displayGrid.choresUnavailable')} />;
      return data.chores.length ? (
        <ul className="space-y-2.5">
          {data.chores.slice(0, tileListLimit(size, 4)).map((c) => {
            const who = memberById.get(c.member_id);
            return (
              <li key={c.id} className="flex items-center gap-2.5">
                <span className={cn('h-2.5 w-2.5 shrink-0 rounded-full', c.status === 'submitted' ? 'bg-amber-400' : 'bg-white/25')} />
                <span className="min-w-0 flex-1 truncate text-white">{c.title}</span>
                {who && <span className="shrink-0 text-xs text-white/70">{firstName(who.display_name)}</span>}
              </li>
            );
          })}
        </ul>
      ) : <Empty icon={CheckCircle2} text={tr('displayGrid.allDone')} />;

    case 'meals':
      if (data.loadStatus?.meals === 'error') return <Unavailable text={tr('displayGrid.mealsUnavailable')} />;
      return data.meals.length ? (
        <ul className="space-y-2">
          {data.meals.map((m) => (
            <li key={m.type} className="flex items-center gap-2.5">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={mealImage(m.name, m.type)} alt="" aria-hidden
                className="h-9 w-9 shrink-0 rounded-lg object-cover ring-1 ring-white/15" />
              <div className="min-w-0">
                <p className="text-[11px] capitalize leading-tight text-white/70">{MEAL_EMOJIS[m.type] ?? '🍽️'} {m.type}</p>
                <p className="truncate font-semibold leading-tight text-white">{m.name}</p>
              </div>
            </li>
          ))}
        </ul>
      ) : <Empty icon={UtensilsCrossed} text={tr('displayGrid.noMealsPlanned')} />;

    case 'grocery':
      if (data.loadStatus?.grocery === 'error') return <Unavailable text={tr('displayGrid.groceryUnavailable')} />;
      return (
        <div className="flex h-full flex-col">
          <p className="text-4xl font-black text-white">{data.grocery.count}<span className="ml-1.5 text-base font-normal text-white/70">items</span></p>
          <ul className="mt-2 space-y-1 text-sm text-white/70">
            {data.grocery.items.slice(0, tileListLimit(size, 4)).map((g) => <li key={g.id} className="truncate">• {g.name}</li>)}
            {data.grocery.count === 0 && <li>{tr('displayGrid.listIsEmpty')}</li>}
          </ul>
        </div>
      );

    case 'members':
      if (data.loadStatus?.members === 'error') return <Unavailable text={tr('displayGrid.membersUnavailable')} />;
      return (
        <div className="flex flex-wrap gap-4">
          {data.members.map((m) => (
            <div key={m.id} className="flex flex-col items-center gap-1.5">
              <Avatar name={m.display_name} color={m.color} size={52} />
              <span className="text-xs text-white/80">{firstName(m.display_name)}</span>
            </div>
          ))}
        </div>
      );

    case 'reminders':
      if (data.loadStatus?.reminders === 'error') return <Unavailable text={tr('displayGrid.remindersUnavailable')} />;
      return data.reminders.length ? (
        <ul className="space-y-2 text-sm">
          {data.reminders.slice(0, tileListLimit(size, 4)).map((r) => (
            <li key={r.id} className="flex items-center gap-2"><Bell className="h-3.5 w-3.5 shrink-0 text-amber-300" /><span className="min-w-0 flex-1 truncate text-white">{r.title}</span></li>
          ))}
        </ul>
      ) : <Empty icon={Bell} text={tr('displayGrid.noRemindersDue')} />;

    case 'birthdays':
      if (data.loadStatus?.members === 'error') return <Unavailable text={tr('displayGrid.birthdaysUnavailable')} />;
      return data.birthdays.length ? (
        <ul className="space-y-2">
          {data.birthdays.map((b) => (
            <li key={b.name} className="flex items-center gap-2"><Cake className="h-4 w-4 shrink-0 text-rose-300" /><span className="text-white">{b.name}</span><span className="ml-auto text-xs text-white/70">{b.date}</span></li>
          ))}
        </ul>
      ) : <Empty icon={Cake} text={tr('displayGrid.noBirthdaysThisWeek')} />;

    case 'notes':
      if (data.loadStatus?.notes === 'error') return <Unavailable text={tr('displayGrid.notesUnavailable')} />;
      return data.notes.length ? (
        <ul className="space-y-2 text-sm">
          {data.notes.slice(0, tileListLimit(size, 3)).map((n) => (
            <li key={n.id}><p className="truncate font-medium text-white">{n.title || 'Note'}</p><p className="truncate text-white/70">{n.body}</p></li>
          ))}
        </ul>
      ) : <Empty icon={StickyNote} text={tr('displayGrid.noPinnedNotes')} />;

    default: return null;
  }
}

function Empty({ icon: Icon, text }: { icon: typeof Calendar; text: string }) {
  return <div className="flex h-full flex-col items-center justify-center py-4 text-center text-white/70"><Icon className="h-8 w-8 opacity-60" /><p className="mt-2 text-sm">{text}</p></div>;
}


function MonthCalendar({ cal }: { cal: DisplayData['calendar'] }) {
  const { fmtDate } = useFormat();
  const first = new Date(cal.year, cal.month, 1).getDay();
  const days = new Date(cal.year, cal.month + 1, 0).getDate();
  const cells: (number | null)[] = [...Array(first).fill(null), ...Array.from({ length: days }, (_, i) => i + 1)];
  const eventSet = new Set(cal.eventDays);
  return (
    <div>
      <p className="mb-2 text-center text-sm font-semibold text-white">{fmtDate(`${cal.year}-${String(cal.month + 1).padStart(2, '0')}-01`, 'MMMM yyyy')}</p>
      <div className="grid grid-cols-7 gap-1 text-center text-[11px]">
        {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => <span key={i} className="text-white/70">{d}</span>)}
        {cells.map((d, i) => (
          <span key={i} className={cn('relative grid h-7 place-items-center rounded-md text-white/80', d === cal.today && 'bg-brand font-bold text-white', d && d !== cal.today && eventSet.has(d) && 'font-semibold text-white')}>
            {d ?? ''}
            {d && d !== cal.today && eventSet.has(d) && <span className="absolute bottom-0.5 h-1 w-1 rounded-full bg-brand" />}
          </span>
        ))}
      </div>
    </div>
  );
}

// ── Now & Next strip ──────────────────────────────────────────────────────────
function NowNextStrip({ events, memberById, now, timezone, clock24 }: {
  events: Ev[]; memberById: Map<string, DisplayData['members'][number]>; now: Date; timezone: string; clock24: boolean;
}) {
  const tr = useTranslations();
  const locale = useLocale().code;
  // The Now/Next countdown follows the reader: the clock and weekday from the
  // locale, "Now" and "in N min" from the catalogue.
  const countdownLabel = (iso: string, at: Date, tz: string) => countdownLabelIn(iso, at, tz, locale, tr);
  const { current, next } = nowAndNext(events, now);
  if (!current && !next) return null;
  const Cell = ({ label, ev, tone }: { label: string; ev: Ev; tone: string }) => {
    const who = ev.assignee_id ? memberById.get(ev.assignee_id) : undefined;
    return (
      <div className="flex min-w-0 flex-1 items-center gap-4 rounded-3xl bg-white/5 p-4 backdrop-blur-md">
        <span className={cn('shrink-0 rounded-full px-3 py-1 text-xs font-bold uppercase tracking-wide', tone)}>{label}</span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-2xl font-black text-white">{ev.title}</p>
          <p className="text-sm text-white/70">
            {ev.all_day ? 'All day' : `${displayTime(ev.starts_at, timezone, locale, clock24)} · ${countdownLabel(ev.starts_at, now, timezone)}`}
            {ev.location ? ` · ${ev.location}` : ''}
          </p>
        </div>
        {who && <Avatar name={who.display_name} color={who.color} size={40} />}
      </div>
    );
  };
  return (
    <div className="flex flex-col gap-3 sm:flex-row">
      {current && <Cell label="Now" ev={current} tone="bg-emerald-400/20 text-emerald-300" />}
      {next && <Cell label={tr('displayGrid.next')} ev={next} tone="bg-violet-400/20 text-violet-200" />}
    </div>
  );
}

// ── Settings panel ────────────────────────────────────────────────────────────
function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button type="button" onClick={() => onChange(!on)} aria-pressed={on}
      className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-sm text-white">
      <span>{label}</span>
      <span className={cn('relative h-5 w-9 rounded-full transition', on ? 'bg-brand' : 'bg-white/20')}>
        <span className={cn('absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all', on ? 'left-4' : 'left-0.5')} />
      </span>
    </button>
  );
}

function SettingsPanel({ settings, onChange }: { settings: DisplaySettings; onChange: (patch: Partial<DisplaySettings>) => void }) {
  const tr = useTranslations();
  const seg = 'rounded-lg px-3 py-1.5 text-sm font-semibold transition';
  return (
    <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
      <p className="mb-3 flex items-center gap-2 text-sm font-bold text-white"><Settings2 className="h-4 w-4" /> {tr('displayGrid.displaySettings')}</p>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {/* Clock format */}
        <div className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-white">
          <span className="text-sm">{tr('displayGrid.clock')}</span>
          <div className="flex gap-1 rounded-lg bg-black/20 p-0.5">
            <button className={cn(seg, !settings.clock24 ? 'bg-brand text-white' : 'text-white/70')} onClick={() => onChange({ clock24: false })}>12h</button>
            <button className={cn(seg, settings.clock24 ? 'bg-brand text-white' : 'text-white/70')} onClick={() => onChange({ clock24: true })}>24h</button>
          </div>
        </div>
        {/* Temp unit */}
        <div className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-white">
          <span className="text-sm">{tr('displayGrid.temperature')}</span>
          <div className="flex gap-1 rounded-lg bg-black/20 p-0.5">
            <button className={cn(seg, settings.tempUnit === 'F' ? 'bg-brand text-white' : 'text-white/70')} onClick={() => onChange({ tempUnit: 'F' })}>°F</button>
            <button className={cn(seg, settings.tempUnit === 'C' ? 'bg-brand text-white' : 'text-white/70')} onClick={() => onChange({ tempUnit: 'C' })}>°C</button>
          </div>
        </div>
        {/* Background: ambient gradient vs family photos */}
        <div className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-white">
          <span className="text-sm">{tr('displayGrid.background')}</span>
          <div className="flex gap-1 rounded-lg bg-black/20 p-0.5">
            <button className={cn(seg, settings.background === 'gradient' ? 'bg-brand text-white' : 'text-white/70')} onClick={() => onChange({ background: 'gradient' })}>{tr('displayGrid.ambient')}</button>
            <button className={cn(seg, settings.background === 'photos' ? 'bg-brand text-white' : 'text-white/70')} onClick={() => onChange({ background: 'photos' })}>{tr('displayGrid.photos')}</button>
          </div>
        </div>
        {/* Gradient theme */}
        <label className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-sm text-white">
          {tr('displayGrid.colorMood')}
          <select value={settings.theme} onChange={(e) => onChange({ theme: e.target.value as ThemeChoice })}
            className="rounded-lg border border-white/10 bg-black/30 px-2 py-1 text-sm capitalize text-white">
            {THEME_OPTIONS.map((t) => <option key={t} value={t} className="bg-slate-900">{t === 'auto' ? 'Auto (time of day)' : t}</option>)}
          </select>
        </label>
        {/* Photo frame idle */}
        <label className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-sm text-white">
          {tr('displayGrid.photoFrame')}
          <select value={settings.idleMinutes} onChange={(e) => onChange({ idleMinutes: Number(e.target.value) })}
            className="rounded-lg border border-white/10 bg-black/30 px-2 py-1 text-sm text-white">
            {IDLE_OPTIONS.map((m) => <option key={m} value={m} className="bg-slate-900">{m === 0 ? 'Off' : `After ${m} min idle`}</option>)}
          </select>
        </label>
        <Toggle on={settings.seconds} onChange={(v) => onChange({ seconds: v })} label={tr('displayGrid.showSeconds')} />
        <Toggle on={settings.ambient} onChange={(v) => onChange({ ambient: v })} label={tr('displayGrid.ambientWash')} />
        <Toggle on={settings.screensaver} onChange={(v) => onChange({ screensaver: v })} label={tr('displayGrid.burnInProtection')} />
      </div>
    </div>
  );
}

// ── Photo-ambient backdrop (Amazon Echo Show look) ───────────────────────────
function PhotoBackdrop({ photos }: { photos: string[] }) {
  const [i, setI] = useState(0);
  useEffect(() => {
    if (photos.length < 2) return;
    const id = setInterval(() => setI((v) => (v + 1) % photos.length), 45_000);
    return () => clearInterval(id);
  }, [photos.length]);
  return (
    <div aria-hidden className="fixed inset-0 -z-10 bg-black">
      {photos.map((p, idx) => (
        // eslint-disable-next-line @next/next/no-img-element
        <img key={p} src={p} alt=""
          className="absolute inset-0 h-full w-full object-cover transition-opacity duration-[4000ms]"
          style={{ opacity: idx === i ? 1 : 0 }} />
      ))}
      {/* Heavy scrim keeps tiles readable over any photo. */}
      <div className="absolute inset-0 bg-black/60" />
      <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-black/50" />
    </div>
  );
}

// ── Shell ─────────────────────────────────────────────────────────────────────
const DRIFT_CSS = `@keyframes displayDrift{0%,100%{transform:translate(0,0)}25%{transform:translate(7px,5px)}50%{transform:translate(-5px,9px)}75%{transform:translate(-7px,-5px)}}`;

type DisplayShellProps = {
  initialTiles: Tile[]; initialSettings: DisplaySettings; data: DisplayData; familyId: string; userId: string;
};

export function DisplayShell(props: DisplayShellProps) {
  // Ownership also bounds drafts, pending writes and setup dismissal. Keep the
  // key here so direct consumers get the same isolation as the dynamic shell.
  return <OwnedDisplayShell key={JSON.stringify([props.familyId, props.userId])} {...props} />;
}

function OwnedDisplayShell({ initialTiles, initialSettings, data, familyId, userId }: DisplayShellProps) {
  const t = useTranslations();
  const tr = useTranslations();
  const locale = useLocale();
  // The Now/Next countdown follows the reader: the clock and weekday from the
  // locale, "Now" and "in N min" from the catalogue.
  const countdownLabel = (iso: string, at: Date, tz: string) => countdownLabelIn(iso, at, tz, locale.code, tr);
  const { success, error: toastError } = useToast();
  // Defense in depth: even the props are re-normalized (SSR throws here are
  // uncatchable by widget boundaries, so the shell must be garbage-proof).
  const [tiles, setTiles] = useState<Tile[]>(() => resolveTiles(initialTiles));
  const [settings, setSettings] = useState<DisplaySettings>(() => normalizeSettings(initialSettings));
  const [persisted, setPersisted] = useState(() => ({ tiles: resolveTiles(initialTiles), settings: normalizeSettings(initialSettings) }));
  const incoming = useRef({ initialTiles, initialSettings });
  const lifecycle = useRef({ active: false });
  const pendingWrite = useRef<object | null>(null);
  const draftRevision = useRef(0);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [now, setNow] = useState<Date>(() => new Date());
  const [isFull, setIsFull] = useState(false);
  const [setupDismissed, setSetupDismissed] = useState<boolean>(() => initialSettings.setupDismissed);
  const [dismissing, setDismissing] = useState(false);
  const memberById = useMemo(() => new Map(data.members.map((m) => [m.id, m])), [data.members]);
  const labelOf = useWidgetLabel();
  // Keep the panel awake for as long as the wall is mounted. Feature-detected
  // and re-acquired on visibilitychange inside the helper; on a browser without
  // the API this is `'unsupported'` and nothing was attempted or promised.
  const wakeLock = useWakeLock();

  useEffect(() => {
    const owner = { active: true };
    lifecycle.current = owner;
    return () => { owner.active = false; pendingWrite.current = null; };
  }, []);

  useEffect(() => {
    if (incoming.current.initialTiles === initialTiles && incoming.current.initialSettings === initialSettings) return;
    incoming.current = { initialTiles, initialSettings };
    const next = { tiles: resolveTiles(initialTiles), settings: normalizeSettings(initialSettings) };
    setPersisted(next);
    // A refresh updates the cancel baseline, but must not replace an active
    // editor draft. Closing after a local save must not reapply old props.
    if (!editing) {
      setTiles(next.tiles);
      setSettings(next.settings);
      setSetupDismissed(next.settings.setupDismissed);
    }
  }, [initialTiles, initialSettings, editing]);

  // Minute-granularity tick drives greeting, ambient theme, and now/next.
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    const onFs = () => setIsFull(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch { /* not supported / denied */ }
  }

  const timezone = displayTimezone(data.timezone).timezone;
  const theme = ambientTheme(settings.theme, now, timezone);
  const part = dayPart(now, timezone);
  // Photo surfaces never come up empty: real family photos win, the curated
  // ambient set stands in until the family uploads some.
  //
  // `data.photos` are STORED references. Family photos are signed here with
  // this display's session (SEC-001) and the signed URL is reused across the
  // 120-second refresh, so the slideshow is not re-downloaded — or remounted,
  // since it is keyed by URL — every two minutes. A photo that cannot be signed
  // is left out rather than shown through its public URL; while the first
  // signing is in flight the frame shows its gradient, not the stock set, so a
  // family's photos do not flash in behind someone else's.
  const media = useFamilyMediaUrls(data.photos);
  const signedPhotos = data.photos.map((p) => media(p)).filter((u): u is string => typeof u === 'string');
  const photosPending = data.photos.some((p) => media(p) === undefined);
  const ambientPhotos = signedPhotos.length ? signedPhotos : photosPending ? [] : [...AMBIENT_FALLBACK_PHOTOS];
  const photoBg = settings.background === 'photos';

  // Echo-style bottom hints, recomputed as the clock ticks.
  const eventsAvailable = data.loadStatus?.events !== 'error';
  const remindersAvailable = data.loadStatus?.reminders !== 'error';
  const mealsAvailable = data.loadStatus?.meals !== 'error';
  const groceryAvailable = data.loadStatus?.grocery !== 'error';
  const choresAvailable = data.loadStatus?.chores !== 'error';
  const membersAvailable = data.loadStatus?.members !== 'error';
  const { next: nextEv } = nowAndNext(eventsAvailable ? data.events : [], now);
  const hints = useMemo(() => buildHints({
    nextEvent: nextEv ? { title: nextEv.title??'', startsAt: nextEv.starts_at } : null,
    dinner: mealsAvailable ? data.meals.find((m) => m.type === 'dinner')?.name ?? null : null,
    groceryCount: groceryAvailable ? data.grocery.count : undefined,
    choresDue: choresAvailable ? data.chores.length : undefined,
    birthdays: membersAvailable ? data.birthdays : [],
    remindersDue: remindersAvailable ? data.reminders.length : undefined,
    // "All clear" is a claim about every fact above; it may only be made when
    // each of them was actually read.
    availabilityKnown: eventsAvailable && remindersAvailable && mealsAvailable && groceryAvailable && choresAvailable && membersAvailable,
  }, now, timezone), [nextEv, data.meals, data.grocery.count, data.chores.length, data.birthdays, data.reminders.length, eventsAvailable, remindersAvailable, mealsAvailable, groceryAvailable, choresAvailable, membersAvailable, now, timezone]);

  const frameNextLine = nextEv ? `Next: ${nextEv.title} · ${countdownLabel(nextEv.starts_at, now, timezone)}` : null;

  function update(id: string, patch: Partial<Tile>) { draftRevision.current += 1; setTiles((t) => t.map((x) => x.id === id ? { ...x, ...patch } : x)); }
  function remove(id: string) { draftRevision.current += 1; setTiles((t) => t.filter((x) => x.id !== id)); }
  function move(id: string, dir: -1 | 1) {
    draftRevision.current += 1;
    setTiles((t) => {
      const i = t.findIndex((x) => x.id === id); const j = i + dir;
      if (i < 0 || j < 0 || j >= t.length) return t;
      const next = [...t]; [next[i], next[j]] = [next[j], next[i]]; return next;
    });
  }
  function add() { draftRevision.current += 1; setTiles((t) => [...t, { id: uid(), widget: 'schedule', size: 'sm' }]); }
  function resetDefault() { draftRevision.current += 1; setTiles(DEFAULT_TILES.map((t) => ({ ...t, id: uid() }))); }
  function cancel() {
    if (pendingWrite.current) return;
    draftRevision.current += 1;
    setTiles(persisted.tiles);
    setSettings(persisted.settings);
    setSetupDismissed(persisted.settings.setupDismissed);
    setEditing(false);
  }

  async function save() {
    const owner = lifecycle.current;
    if (!owner.active || pendingWrite.current) return;
    // Both actions replace one stored row. Acquire synchronously, before React
    // flushes a busy state, so a delayed dismissal cannot overwrite a save.
    const write = {};
    pendingWrite.current = write;
    const revision = draftRevision.current;
    setSaving(true);
    try {
      const supabase = createClient();
      const { error } = await supabase.from('display_layouts')
        .upsert({ family_id: familyId, tiles: tiles as never, settings: settings as never, updated_by: userId }, { onConflict: 'family_id' });
      if (!owner.active) return;
      if (error) { toastError(describeDbError(error)); return; }
      setPersisted({ tiles, settings });
      success(tr('displayGrid.displaySaved'));
      if (draftRevision.current === revision) setEditing(false);
    } catch (error) {
      if (owner.active) toastError(error instanceof Error ? error.message : tr('displayGrid.saveFailed'));
    } finally {
      if (pendingWrite.current === write) pendingWrite.current = null;
      if (owner.active) setSaving(false);
    }
  }

  /**
   * Dismiss the first-run card — and only claim it if the row was written.
   *
   * The flag rides in the SAME `display_layouts.settings` blob as the rest of
   * the display preferences (normalized by `normalizeSettings`), so it is per
   * family and survives the tablet being wiped. A failed write leaves the card
   * on screen with the error toast: an optimistic hide would silently come back
   * on the next load and look like a bug in the product rather than an outage.
   */
  async function dismissSetup() {
    const owner = lifecycle.current;
    if (!owner.active || pendingWrite.current) return;
    const write = {};
    pendingWrite.current = write;
    setDismissing(true);
    const nextSettings: DisplaySettings = { ...settings, setupDismissed: true };
    try {
      const supabase = createClient();
      const { error } = await supabase.from('display_layouts')
        .upsert({ family_id: familyId, tiles: tiles as never, settings: nextSettings as never, updated_by: userId }, { onConflict: 'family_id' });
      if (!owner.active) return;
      if (error) {
        console.error('[display] setup card dismissal write failed', error);
        toastError(describeDbError(error));
        return;
      }
      setSettings((current) => ({ ...current, setupDismissed: true }));
      setPersisted((current) => ({ ...current, settings: { ...current.settings, setupDismissed: true } }));
      setSetupDismissed(true);
    } catch (error) {
      if (!owner.active) return;
      console.error('[display] setup card dismissal write failed', error);
      toastError(error instanceof Error ? error.message : tr('displayGrid.dismissFailed'));
    } finally {
      if (pendingWrite.current === write) pendingWrite.current = null;
      if (owner.active) setDismissing(false);
    }
  }

  const dayIcon = part === 'night' || part === 'evening' ? Moon : Sun;
  const DayIcon = dayIcon;

  return (
    <DisplayWeatherProvider unit={settings.tempUnit}>
      <style>{DRIFT_CSS}</style>
      {/* Background — Echo-Show photo ambience, or the time-of-day gradient wash */}
      {photoBg ? (
        <PhotoBackdrop photos={ambientPhotos} />
      ) : (
        <>
          <div className="fixed inset-0 -z-10 bg-[#0b1020]" style={settings.ambient ? { backgroundImage: theme.gradient } : undefined} />
          {settings.ambient && (
            <div aria-hidden className="pointer-events-none fixed inset-0 -z-10 opacity-40">
              <div className="absolute -left-24 top-10 h-72 w-72 rounded-full blur-3xl" style={{ background: theme.glow }} />
              <div className="absolute -right-16 bottom-0 h-80 w-80 rounded-full blur-3xl" style={{ background: theme.glow }} />
            </div>
          )}
          {/* The wash's brightest stops (pink-300 at dawn, sky-300 in the
              morning, orange-400 in the evening) put white text at 1.7-3.7:1,
              measured from the pixels. The display's own ink over the wash and
              its glows keeps each theme's hue while every text clears AA
              (tests/the-kitchen-display-text-is-readable-on-its-ambient-wash). */}
          {settings.ambient && <div aria-hidden className="pointer-events-none fixed inset-0 -z-10 bg-[#0b1020]/75" />}
        </>
      )}

      <div
        className={cn(
          // A dark presentation in either theme: the light theme's palette
          // remap (app/globals.css) must leave its shades as drawn.
          'kitchen-display keep-dark-palette flex min-h-dvh flex-col p-4 text-white sm:p-6 lg:p-6',
          // Kiosk fit: on large screens the display is exactly one viewport tall
          // and the tile grid divides whatever height is left — no page scroll.
          // (Edit mode restores normal flow so the settings panel can scroll.)
          !editing && 'lg:h-dvh lg:overflow-hidden',
        )}
        style={settings.screensaver && !editing ? { animation: 'displayDrift 100s ease-in-out infinite' } : undefined}
      >
        {/* Header chrome */}
        <header className="flex shrink-0 flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.25em] text-white/70">
              <DayIcon className="h-3.5 w-3.5" /> {tr('displayGrid.bubalyKitchen')}
            </p>
            <h1 className="mt-1 truncate text-3xl font-black sm:text-4xl lg:text-5xl">{greeting(part, data.familyName)}</h1>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <WeatherChip />
            <AmbientClock clock24={settings.clock24} seconds={settings.seconds} timezone={timezone} />
            <div className="flex items-center gap-1.5">
              <button onClick={toggleFullscreen} title={isFull ? tr('dialogTitle.exitFullscreen') : tr('dialogTitle.fullscreen')}
                className="grid h-10 w-10 place-items-center rounded-full bg-white/10 text-white/80 transition hover:bg-white/20 coarse:min-h-11 coarse:min-w-11">
                {isFull ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
              </button>
              <Link href="/display/setup" title={tr('displayGrid.setUpThisDisplay')}
                className="grid h-10 w-10 place-items-center rounded-full bg-white/10 text-white/80 transition hover:bg-white/20 coarse:min-h-11 coarse:min-w-11">
                <MonitorCog className="h-4 w-4" />
              </Link>
              <button onClick={() => setEditing((v) => !v)} title={tr('displayGrid.editDisplay')}
                className={cn('grid h-10 w-10 place-items-center rounded-full transition coarse:min-h-11 coarse:min-w-11', editing ? 'bg-brand text-white' : 'bg-white/10 text-white/80 hover:bg-white/20')}>
                <Pencil className="h-4 w-4" />
              </button>
              <Link href="/dashboard" title={tr('displayGrid.exitDisplay')}
                className="grid h-10 w-10 place-items-center rounded-full bg-white/10 text-white/80 transition hover:bg-white/20 coarse:min-h-11 coarse:min-w-11">
                <X className="h-4 w-4" />
              </Link>
            </div>
          </div>
        </header>

        {data.timezoneFallback && <p role="status" className="mt-3 text-xs text-amber-200">{tr('displayGrid.timezoneFallback')}</p>}
        {data.loadStatus && Object.values(data.loadStatus).some((status) => status === 'error') && (
          <p role="status" className="mt-3 text-sm text-amber-200">{tr('displayGrid.dataUnavailable')}</p>
        )}

        {/* Now & Next */}
        <div className="mt-4 shrink-0">
          <WidgetBoundary label="now-next" fallback={KIOSK_FALLBACK}>
            <NowNextStrip events={eventsAvailable ? data.events : []} memberById={memberById} now={now} timezone={timezone} clock24={settings.clock24} />
          </WidgetBoundary>
        </div>

        {/* First run: how to make this tablet behave like a wall display. Hidden
            while editing so the settings panel owns the screen. */}
        {!editing && !setupDismissed && (
          <WidgetBoundary label="setup-card" fallback={KIOSK_FALLBACK}>
            <DisplaySetupCard wakeLock={wakeLock} onDismiss={() => void dismissSetup()} dismissing={dismissing || saving} />
          </WidgetBoundary>
        )}

        {/* Editor toolbar */}
        {editing && (
          <div className="mt-5 space-y-4">
            <SettingsPanel settings={settings} onChange={(patch) => { draftRevision.current += 1; setSettings((s) => ({ ...s, ...patch })); }} />
            <div className="flex flex-wrap items-center justify-end gap-2">
              <button onClick={add} className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-3 py-1.5 text-sm text-white hover:bg-white/10"><Plus className="h-4 w-4" /> {tr('displayGrid.addTile')}</button>
              <button onClick={resetDefault} className="rounded-lg border border-white/15 px-3 py-1.5 text-sm text-white/70 hover:bg-white/10">{tr('displayGrid.resetLayout')}</button>
              <button onClick={cancel} disabled={saving || dismissing} className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-3 py-1.5 text-sm text-white hover:bg-white/10 disabled:opacity-60"><X className="h-4 w-4" /> {tr('displayGrid.cancel')}</button>
              <button onClick={save} disabled={saving || dismissing} className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-4 py-1.5 text-sm font-semibold text-white hover:brightness-95 disabled:opacity-60"><Check className="h-4 w-4" /> {saving ? 'Saving…' : 'Save'}</button>
            </div>
          </div>
        )}

        {/* Tile grid — on large screens rows are viewport fractions
            (minmax(0,1fr) inside the flex-1 slot), so the default layout fills
            the screen edge-to-edge and adding tiles makes rows proportionally
            shorter instead of pushing content below the fold. */}
        <div className={cn(
          'mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6 lg:gap-4',
          editing
            ? 'lg:auto-rows-[152px]'
            : 'min-h-0 flex-1 overflow-y-auto lg:auto-rows-[minmax(88px,1fr)]',
        )}>
          {tiles.map((tile) => (
            <section key={tile.id} className={cn(
              'relative flex min-h-[172px] flex-col overflow-hidden rounded-[1.75rem] border border-white/10 bg-white/[0.06] p-5 shadow-[0_8px_30px_rgba(0,0,0,0.25)] backdrop-blur-xl lg:min-h-0',
              sizeClass(tile.size), editing && 'ring-1 ring-brand/50',
            )}>
              {tile.widget !== 'featured' && tile.widget !== 'clock' && tile.widget !== 'service' && (
                <div className="mb-3 flex shrink-0 items-center gap-2 text-sm font-bold text-white/70">
                  {(() => { const Icon = WIDGETS.find((w) => w.key === tile.widget)?.icon ?? Calendar; return <Icon className="h-4 w-4 shrink-0" />; })()}
                  <span className="truncate">{labelOf(tile.widget as WidgetKey)}</span>
                </div>
              )}
              {/* Body flexes to fill the tile; list widgets scroll (scrollbar
                  hidden) as a safety net so nothing is ever hard-clipped, while
                  the size-aware widgets above keep content fitting by design.
                  A tile that can scroll is a named region the keyboard can
                  reach (axe scrollable-region-focusable, desktop width). */}
              {tile.widget === 'featured' || tile.widget === 'service' ? (
              <div className="h-full">
                <WidgetBoundary label={tile.widget} fallback={KIOSK_FALLBACK}>
                  {tile.widget === 'service'
                    ? <ServiceTile href={tile.href ?? '/dashboard'} />
                    : <WidgetBody widget={tile.widget} size={tile.size} data={data} memberById={memberById} now={now} settings={settings} />}
                </WidgetBoundary>
              </div>
              ) : (
              <div role="region" tabIndex={0} aria-label={labelOf(tile.widget as WidgetKey)} className="min-h-0 flex-1 overflow-y-auto scrollbar-none rounded-xl focus-ring">
                <WidgetBoundary label={tile.widget} fallback={KIOSK_FALLBACK}>
                  <WidgetBody widget={tile.widget} size={tile.size} data={data} memberById={memberById} now={now} settings={settings} />
                </WidgetBoundary>
              </div>
              )}

              {editing && (
                <div className="absolute inset-0 flex flex-col justify-between bg-black/75 p-3 backdrop-blur-sm">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-white/70">{t('displayGrid.tile')}</span>
                    <div className="flex gap-1">
                      <button aria-label={tr('a11y.moveUp')} onClick={() => move(tile.id, -1)} className="rounded p-1 text-white hover:bg-white/10"><ArrowUp className="h-4 w-4" /></button>
                      <button aria-label={tr('a11y.moveDown')} onClick={() => move(tile.id, 1)} className="rounded p-1 text-white hover:bg-white/10"><ArrowDown className="h-4 w-4" /></button>
                      <button aria-label={tr('a11y.delete')} onClick={() => remove(tile.id)} className="rounded p-1 text-rose-300 hover:bg-white/10"><Trash2 className="h-4 w-4" /></button>
                    </div>
                  </div>
                  <div className="space-y-2">
                    <label className="block text-xs text-white/70">{tr('displayGrid.section')}
                      <select
                        value={tile.widget === 'service' ? `service:${tile.href ?? ''}` : tile.widget}
                        onChange={(e) => {
                          const v = e.target.value;
                          // "service:<href>" pins ANY app feature as a launcher
                          // tile; a plain key selects a built-in display widget.
                          if (v.startsWith('service:')) update(tile.id, { widget: SERVICE_WIDGET, href: v.slice('service:'.length) });
                          else update(tile.id, { widget: v as WidgetKey, href: undefined });
                        }}
                        className="mt-1 h-9 w-full rounded-lg border border-white/15 bg-slate-900 px-2 text-sm text-white"
                      >
                        <optgroup label={t('displayGrid.displayWidgets')}>
                          {WIDGETS.map((w) => <option key={w.key} value={w.key}>{labelOf(w.key)}</option>)}
                        </optgroup>
                        <optgroup label={t('displayGrid.allServicesFeatures')}>
                          {ALL_SERVICES_CATALOG.map((s) => (
                            <option key={s.href} value={`service:${s.href}`}>{s.label}</option>
                          ))}
                        </optgroup>
                      </select>
                    </label>
                    <label className="block text-xs text-white/70">{tr('displayGrid.size')}
                      <select value={tile.size} onChange={(e) => update(tile.id, { size: e.target.value as TileSize })} className="mt-1 h-9 w-full rounded-lg border border-white/15 bg-slate-900 px-2 text-sm text-white">
                        {SIZES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
                      </select>
                    </label>
                  </div>
                </div>
              )}
            </section>
          ))}
        </div>

        {/* Footer band (padded clear of the hints ticker; hidden on the kiosk
            fit so the grid gets the full viewport — the pencil still edits) */}
        <p className={cn('mb-12 mt-6 flex items-center justify-center gap-2 text-center text-xs text-white/70', !editing && 'lg:hidden')}>
          <Sparkles className="h-3.5 w-3.5" /> {data.familyName} {tr('displayGrid.bubalyKitchenDisplay')}
          {!editing && <button onClick={() => setEditing(true)} className="ml-1 inline-flex items-center gap-1 text-white/80 hover:text-white">{tr('displayGrid.customize')} <ArrowRight className="h-3 w-3" /></button>}
        </p>
      </div>

      {/* Echo-style rotating hints, pinned to the bottom */}
      {!editing && <WidgetBoundary label="hints" fallback={KIOSK_FALLBACK}><HintsTicker hints={hints} /></WidgetBoundary>}

      {/* Idle photo frame (family photos + clock) — wakes on any interaction */}
      {!editing && (
        <WidgetBoundary label="photo-frame" fallback={KIOSK_FALLBACK}>
          <PhotoFrame
            photos={ambientPhotos}
            idleMinutes={settings.idleMinutes}
            clock24={settings.clock24}
            timezone={timezone}
            nextLine={frameNextLine}
          />
        </WidgetBoundary>
      )}
    </DisplayWeatherProvider>
  );
}

/** Back-compat helper for the settings blob coming off `display_layouts`. */
export function resolveDisplaySettings(raw: unknown): DisplaySettings {
  return normalizeSettings(raw ?? DEFAULT_DISPLAY_SETTINGS);
}
