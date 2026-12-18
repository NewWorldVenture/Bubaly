import Link from 'next/link';
import {
  Cake, Calendar, CheckCircle2, ChevronRight,
  ListChecks, Plus, ShoppingCart, Sparkles, Users,
  Wand2, ScanLine, Monitor, Sun, Bell, MessageCircle,
} from 'lucide-react';
import { createServer } from '@/lib/supabase/server';
import { settleAll } from '@/lib/supabase/settle';
import { isAdmin } from '@/lib/constants/roles';
import type { UserContext } from '@/lib/supabase/auth';
import { Avatar } from '@/components/ui/avatar';
import { DashboardWeather } from '@/components/dashboard/dashboard-weather';
import { createFormat, firstName } from '@/lib/utils/format';
import { cn } from '@/lib/utils/cn';
import { getLocaleContext, getTranslations } from '@/lib/i18n/server';
import { dayPhase, phaseGreeting } from '@/lib/home/time-of-day';
import { dayKeyInTz, zonedDayBoundsMs, addDaysToDayKey, weekStartDayKey, scopeFromUserContext } from '@/lib/services/scope';
import { readCompleteCalendarOccurrences, projectCalendarOccurrences } from '@/lib/services/calendar/search-occurrences';
import { CALENDAR_SOURCE_ARCHIVE_ENABLED } from '@/lib/calendar/source-capability';
import { readOnOpenGroceryLists } from '@/lib/services/groceries';

const ACCENT = ['bg-violet-500', 'bg-emerald-500', 'bg-orange-500', 'bg-rose-500', 'bg-blue-500', 'bg-teal-500'];
const MEAL_EMOJIS: Record<string, string> = { breakfast: '🍳', lunch: '🥗', dinner: '🍽️', snack: '🍎' };
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

// Every bound below is the FAMILY's, not the host's.
//
// `setHours(0, 0, 0, 0)` is the server's midnight, which on a UTC host is 17:00
// in California and 11:00 the same morning in Sydney. This dashboard's "today",
// "this week" and "next 7 / 14 days" all hung off it, so a household opening it
// after their afternoon cutover saw tomorrow's day and lost today's — every
// day. Same defect and same fix as the kitchen display
// (app/(app)/display/page.tsx:122).
//
// Day KEYS rather than millisecond arithmetic: `+ 7 * 86400000` drifts by an
// hour across a DST boundary, and `zonedDayBoundsMs` re-resolves each key onto a
// real local midnight. `weekStartDayKey` keeps the Monday-start week the strip
// already used.
function dayBounds(tz: string) {
  const todayKey = dayKeyInTz(new Date(), tz);
  const today = zonedDayBoundsMs(todayKey, tz);
  const weekStartKey = weekStartDayKey(todayKey);
  return {
    start: new Date(today.start),
    end: new Date(today.end),
    in14: new Date(zonedDayBoundsMs(addDaysToDayKey(todayKey, 14), tz).start),
    // DATE columns are compared as day keys: the ISO date of a family's local
    // midnight is the day before for every family east of Greenwich.
    todayKey,
    weekStartKey,
    weekEndKey: addDaysToDayKey(weekStartKey, 7),
  };
}

/** Whole calendar days from one day key to another (negative when `to` is earlier). */
function daysBetweenDayKeys(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

function StatCard({ href, label, value, icon: Icon, bg, linkLabel }: {
  href: string; label: string; value: number; icon: React.ComponentType<{ className?: string }>;
  bg: string; linkLabel: string;
}) {
  return (
    <Link href={href} className="flex flex-col rounded-2xl border border-border bg-surface/40 p-5 transition hover:bg-elevated">
      <div className="flex items-center gap-3">
        <div className={cn('grid h-11 w-11 place-items-center rounded-xl', bg)}>
          <Icon className="h-5 w-5 text-fg" />
        </div>
        <div>
          <p className="text-2xl font-bold leading-none">{value}</p>
          <p className="mt-0.5 text-xs text-muted">{label}</p>
        </div>
      </div>
      <p className="mt-3 text-xs font-semibold text-brand-text">{linkLabel} →</p>
    </Link>
  );
}

export async function FamilyDashboard({ ctx }: { ctx: UserContext }) {
  const tr = await getTranslations();
  // A SERVER component, so the locale comes from the request rather than from a
  // hook — useLocale() here is a build error, which is how this was caught.
  const { locale } = await getLocaleContext();
  // A formatter bound to the FAMILY's zone: the bare `fmtTime` and the
  // `toLocaleDateString(locale.code, …)` / `d.getDate()` badge rendered each
  // event's clock and day in the host's zone.
  const { fmtTime, fmtDate } = createFormat(locale.code, undefined, ctx.active.family.timezone || 'UTC');
  const familyId = ctx.active.familyId;
  const supabase = await createServer();
  const { start, end, in14, todayKey, weekStartKey, weekEndKey } = dayBounds(ctx.active.family.timezone || 'UTC');
  const calendarRead = CALENDAR_SOURCE_ARCHIVE_ENABLED ? Promise.resolve(null)
    : readCompleteCalendarOccurrences(scopeFromUserContext(ctx, supabase, { tz: ctx.active.family.timezone ?? '' }), {
      from: start.toISOString(), to: in14.toISOString(),
    });

  const [
    calendarRes,
    { count: openChores },
    { count: dueTodayCount },
    { data: weekPlans },
    { data: members },
    { data: groceryItems, error: groceryError },
    { data: dueTasks },
    { count: doneCount },
    { count: totalCount },
    { count: notStartedCount },
    { data: overdueReminders },
    { count: unreadMessages },
  ] = await settleAll([
    calendarRead,
    supabase.from('chore_assignments').select('id', { count: 'exact', head: true })
      .eq('family_id', familyId).in('status', ['todo', 'in_progress']),
    // Due today is the family's day, as a range (the home page's): `due_at` is
    // a timestamptz and a date-only board chore is due at the family's
    // midnight (`choreDueAt`), so an equality on the bare date — UTC midnight
    // to Postgres — counted none of them outside UTC.
    supabase.from('chore_assignments').select('id', { count: 'exact', head: true })
      .eq('family_id', familyId).gte('due_at', start.toISOString()).lt('due_at', end.toISOString()).in('status', ['todo', 'in_progress']),
    supabase.from('meal_plans').select('plan_date, meal_type, meal_id')
      .eq('family_id', familyId)
      .gte('plan_date', weekStartKey)
      .lt('plan_date', weekEndKey)
      .order('plan_date'),
    supabase.from('family_members').select('*').eq('family_id', familyId).eq('is_active', true).order('created_at'),
    // Only lists the family has not archived (readOnOpenGroceryLists).
    readOnOpenGroceryLists(supabase, familyId, (lists) => supabase.from('grocery_items').select('id, name, is_checked').eq('family_id', familyId)
      .in('list_id', lists).eq('is_checked', false).order('created_at').limit(6)),
    supabase.from('chore_assignments')
      .select('id, due_at, status, member_id, chore_id')
      .eq('family_id', familyId).in('status', ['todo', 'in_progress']).order('due_at').limit(4),
    // Finished is 'approved' as well as 'done': a chore that needs approval
    // (the default) never passes through 'done' (lib/services/tasks,
    // FINISHED_STATUSES), so counting 'done' alone read 0% for such a family.
    supabase.from('chore_assignments').select('id', { count: 'exact', head: true })
      .eq('family_id', familyId).in('status', ['approved', 'done']),
    supabase.from('chore_assignments').select('id', { count: 'exact', head: true })
      .eq('family_id', familyId),
    supabase.from('chore_assignments').select('id', { count: 'exact', head: true })
      .eq('family_id', familyId).eq('status', 'todo'),
    supabase.from('family_reminders').select('id, title, remind_at').eq('family_id', familyId)
      .not('status', 'in', '(done,dismissed)').lt('remind_at', start.toISOString()).order('remind_at').limit(3),
    // Unread means waiting for ME: not deleted, not my own (a sender is never
    // in `read_by`), not yet read. The same filters as the sidebar badge.
    supabase.from('family_messages').select('id', { count: 'exact', head: true })
      .eq('family_id', familyId).is('deleted_at', null).neq('sender_id', ctx.user.id)
      .not('read_by', 'cs', `{${ctx.user.id}}`),
  ]);
  // A grocery read that failed (the items, or the open-list read in front of
  // them) is not an empty list: the card says it could not load, no advice is
  // drawn from a count nobody read, and the assistant card does not turn the
  // missing advice into "Everything looks on track".
  const groceryUnavailable = Boolean(groceryError);
  if (groceryError) console.error('[family-dashboard] grocery read failed', groceryError);
  const calendarData = calendarRes && 'ok' in calendarRes && calendarRes.ok ? calendarRes.data : null;
  const calendarUnavailable = calendarData === null;
  const calendarEvents = calendarData ? projectCalendarOccurrences(calendarData.occurrences).events : [];
  const timezone = ctx.active.family.timezone || 'UTC';
  const tomorrowKey = dayKeyInTz(end, timezone), horizonKey = dayKeyInTz(in14, timezone);
  const todayCalendarEvents = calendarEvents.filter(event => event.all_day
    ? event.startDate === todayKey
    : Date.parse(event.starts_at) >= start.getTime() && Date.parse(event.starts_at) < end.getTime());
  const upcomingCalendarEvents = calendarEvents.filter(event => event.all_day
    ? event.startDate !== null && event.startDate >= tomorrowKey && event.startDate <= horizonKey
    : Date.parse(event.starts_at) >= end.getTime() && Date.parse(event.starts_at) <= in14.getTime());
  const todayEvents = todayCalendarEvents.slice(0, 8);
  const upcomingEvents = upcomingCalendarEvents.slice(0, 5);

  // Resolve real chore titles for the "Tasks Due" list (no embedded join in types).
  const dueChoreIds = [...new Set((dueTasks ?? []).map((t) => t.chore_id))];
  const { data: dueChores } = dueChoreIds.length
    ? await supabase.from('chores').select('id, title').in('id', dueChoreIds)
    : { data: [] as { id: string; title: string }[] };
  const choreTitleById = new Map((dueChores ?? []).map((c) => [c.id, c.title]));

  // Birthdays today or in the next 7 days, on the FAMILY's calendar. The days
  // are listed rather than compared as a 'MM-DD' range: a range from '12-28' to
  // '01-04' contains nothing, so no January birthday was ever "soon".
  const birthdayDays = new Set(Array.from({ length: 8 }, (_, i) => addDaysToDayKey(todayKey, i).slice(5)));
  const birthdayCount = (members ?? []).filter((m) => m.birthday && birthdayDays.has(m.birthday.slice(5, 10))).length;

  const total = totalCount ?? 0;
  const done = doneCount ?? 0;
  const notStarted = notStartedCount ?? 0;
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;
  const r = 40; const circ = 2 * Math.PI * r;

  const greeting = phaseGreeting(dayPhase(new Date(), ctx.active.family.timezone || 'UTC'), tr);

  // Suggestions derived from real family data — never fabricated.
  const suggestions: { icon: typeof Calendar; text: string; cta: string; href: string }[] = [];
  if ((openChores ?? 0) > 0) {
    suggestions.push({ icon: CheckCircle2, text: openChores === 1 ? tr('familyDashboard.openTasksOne') : tr('familyDashboard.openTasksMany', { n: openChores ?? 0 }), cta: tr('familyDashboard.viewTasks'), href: '/dashboard/chores' });
  }
  if (!groceryUnavailable && (weekPlans?.length ?? 0) > 0 && (groceryItems?.length ?? 0) === 0) {
    suggestions.push({ icon: ShoppingCart, text: tr('familyDashboard.mealsNoGroceries'), cta: tr('familyDashboard.buildList'), href: '/dashboard/grocery' });
  }
  if (upcomingCalendarEvents.length > 0) {
    suggestions.push({ icon: Calendar, text: upcomingCalendarEvents.length === 1 ? tr('familyDashboard.upcomingEventsOne') : tr('familyDashboard.upcomingEventsMany', { n: upcomingCalendarEvents.length }), cta: tr('familyDashboard.viewCalendar'), href: '/dashboard/calendar' });
  }
  if (birthdayCount > 0) {
    suggestions.push({ icon: Cake, text: birthdayCount === 1 ? tr('familyDashboard.birthdaysOne') : tr('familyDashboard.birthdaysMany', { n: birthdayCount }), cta: tr('familyDashboard.viewMembers'), href: '/dashboard/settings#members' });
  }
  if ((overdueReminders?.length ?? 0) > 0) {
    suggestions.push({ icon: Bell, text: overdueReminders!.length === 1 ? tr('familyDashboard.overdueRemindersOne') : tr('familyDashboard.overdueRemindersMany', { n: overdueReminders!.length }), cta: tr('familyDashboard.checkReminders'), href: '/dashboard/reminders' });
  }
  if ((unreadMessages ?? 0) > 0) {
    suggestions.push({ icon: MessageCircle, text: unreadMessages === 1 ? tr('familyDashboard.unreadMessagesOne') : tr('familyDashboard.unreadMessagesMany', { n: unreadMessages ?? 0 }), cta: tr('familyDashboard.openMessages'), href: '/dashboard/messages' });
  }

  // Week meal map — just show meal_type per slot (no join needed)
  type MealRow = { plan_date: string; meal_type: string; meal_id: string | null };
  const mealMap: Record<number, MealRow> = {};
  for (const p of (weekPlans ?? []) as MealRow[]) {
    // A DATE's weekday, read in no zone at all (UTC in, UTC out).
    const idx = (new Date(p.plan_date + 'T00:00:00Z').getUTCDay() + 6) % 7;
    if (!mealMap[idx]) mealMap[idx] = p;
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
            {greeting} <span>👋</span>
          </h1>
          <p className="mt-1 text-sm text-muted">{tr('familyDashboard.heresWhatsHappeningWithYourFamily')}</p>
        </div>
        <DashboardWeather />
      </div>

      {/* Stat cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
        {calendarUnavailable ? (
          <div role="status" className="rounded-2xl border border-border bg-surface/40 p-5">
            <p className="text-xs text-muted">{tr('familyDashboard.eventsToday')}</p>
            <p className="mt-2 text-sm text-muted">{tr('homeCalendar.todayUnavailable')}</p>
            <Link href="/dashboard/calendar" className="mt-3 block text-xs font-semibold text-brand-text">{tr('familyDashboard.cta.viewCalendar')} →</Link>
          </div>
        ) : <StatCard href="/dashboard/calendar" label={tr('familyDashboard.eventsToday')} value={todayCalendarEvents.length} icon={Calendar} bg="bg-violet-600" linkLabel={tr('familyDashboard.cta.viewCalendar')} />}
        <StatCard href="/dashboard/chores" label={tr('familyDashboard.openTasks')} value={openChores ?? 0} icon={CheckCircle2} bg="bg-emerald-600" linkLabel={tr('familyDashboard.cta.viewTasks')} />
        <StatCard href="/dashboard/chores" label={tr('familyDashboard.dueToday')} value={dueTodayCount ?? 0} icon={ListChecks} bg="bg-orange-500" linkLabel={tr('familyDashboard.cta.viewChores')} />
        <StatCard href="/dashboard/settings#members" label={tr('familyDashboard.birthdaysSoon')} value={birthdayCount} icon={Cake} bg="bg-rose-500" linkLabel={tr('familyDashboard.cta.viewAll')} />
        <StatCard href="/dashboard/reminders" label={tr('familyDashboard.overdueAlerts')} value={overdueReminders?.length ?? 0} icon={Bell} bg="bg-amber-500" linkLabel={tr('familyDashboard.cta.viewReminders')} />
        <StatCard href="/dashboard/messages" label={tr('familyDashboard.unreadMessages')} value={unreadMessages ?? 0} icon={MessageCircle} bg="bg-blue-600" linkLabel={tr('familyDashboard.cta.openMessages')} />
      </div>

      {/* AI tools */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {[
          { href: '/dashboard/inbox', label: tr('familyDashboard.tool.magicImport.label'), desc: tr('familyDashboard.tool.magicImport.desc'), icon: Wand2, bg: 'bg-violet-600' },
          { href: '/dashboard/scan', label: tr('familyDashboard.tool.scanFlyer.label'), desc: tr('familyDashboard.tool.scanFlyer.desc'), icon: ScanLine, bg: 'bg-blue-600' },
          { href: '/dashboard/briefing', label: tr('familyDashboard.tool.dailyBriefing.label'), desc: tr('familyDashboard.tool.dailyBriefing.desc'), icon: Sun, bg: 'bg-amber-500' },
          { href: '/dashboard/assistant', label: tr('familyDashboard.tool.aiAssistant.label'), desc: tr('familyDashboard.tool.aiAssistant.desc'), icon: Sparkles, bg: 'bg-emerald-600' },
          { href: '/display', label: tr('familyDashboard.tool.kitchenDisplay.label'), desc: tr('familyDashboard.tool.kitchenDisplay.desc'), icon: Monitor, bg: 'bg-rose-500' },
        ].map((t) => (
          <Link key={t.href} href={t.href} className="group flex items-center gap-3 rounded-2xl border border-border bg-surface/40 p-4 transition hover:bg-elevated">
            <div className={cn('grid h-10 w-10 shrink-0 place-items-center rounded-xl', t.bg)}>
              <t.icon className="h-5 w-5 text-fg" />
            </div>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold">{t.label}</p>
              <p className="truncate text-xs text-muted">{t.desc}</p>
            </div>
          </Link>
        ))}
      </div>

      {/* Row 2: Schedule | Upcoming | AI widget */}
      <div className="grid gap-5 lg:grid-cols-3">
        {/* Today's schedule */}
        <div className="rounded-2xl border border-border bg-surface/40 p-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-semibold">{tr('familyDashboard.todaysSchedule')}</h2>
            <Link href="/dashboard/calendar" className="text-xs font-semibold text-brand-text">{tr('familyDashboard.viewCalendar')}</Link>
          </div>
          {calendarUnavailable ? <p role="status" className="py-10 text-sm text-muted">{tr('homeCalendar.todayUnavailable')}</p> : todayEvents.length > 0 ? (
            <ul className="space-y-3">
              {todayEvents.map((e, i) => (
                <li key={e.occurrenceKey} className="flex items-center gap-3">
                  <span className="w-14 shrink-0 text-xs text-muted tabular-nums">
                    {e.all_day ? 'All Day' : fmtTime(e.starts_at)}
                  </span>
                  <div className={cn('h-2.5 w-2.5 shrink-0 rounded-full', ACCENT[i % ACCENT.length])} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{e.title}</p>
                    {e.location && <p className="truncate text-xs text-muted">{e.location}</p>}
                  </div>
                  <div className="flex -space-x-1.5">
                    {(members ?? []).slice(0, 2).map((m) => (
                      <Avatar key={m.id} name={m.display_name} color={m.color} size={22} className="ring-1 ring-bg" />
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <div className="flex flex-col items-center justify-center py-10 text-center">
              <Calendar className="h-8 w-8 text-muted/30" />
              <p className="mt-2 text-sm text-muted">{tr('familyDashboard.nothingScheduledToday')}</p>
            </div>
          )}
          <Link href="/dashboard/calendar" className="mt-4 flex items-center gap-1 text-xs text-muted hover:text-fg/80">
            {tr('familyDashboard.viewFullCalendar')} <ChevronRight className="h-3 w-3" />
          </Link>
        </div>

        {/* Upcoming Events */}
        <div className="rounded-2xl border border-border bg-surface/40 p-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-semibold">{tr('familyDashboard.upcomingEvents')}</h2>
            <Link href="/dashboard/calendar" className="text-xs font-semibold text-brand-text">{tr('familyDashboard.viewAll')}</Link>
          </div>
          {calendarUnavailable ? <p role="status" className="py-10 text-sm text-muted">{tr('homeCalendar.upcomingUnavailable')}</p> : upcomingEvents.length > 0 ? (
            <ul className="space-y-3">
              {upcomingEvents.map((e, i) => {
                return (
                  <li key={e.occurrenceKey} className="flex items-center gap-3">
                    <div className={cn('grid h-11 w-11 shrink-0 place-items-center rounded-lg text-center text-fg', ACCENT[i % ACCENT.length])}>
                      <div>
                        <p className="text-[9px] font-bold uppercase">{fmtDate(e.all_day ? e.startDate! : e.starts_at, 'MMM')}</p>
                        <p className="text-base font-black leading-none">{fmtDate(e.all_day ? e.startDate! : e.starts_at, 'd')}</p>
                      </div>
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold">{e.title}</p>
                      <p className="text-xs text-muted">{e.all_day ? 'All Day' : fmtTime(e.starts_at)}</p>
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <div className="flex flex-col items-center justify-center py-10 text-center">
              <Calendar className="h-8 w-8 text-muted/30" />
              <p className="mt-2 text-sm text-muted">{tr('familyDashboard.noUpcomingEvents')}</p>
            </div>
          )}
          <Link href="/dashboard/calendar" className="mt-4 flex items-center gap-1 text-xs text-muted hover:text-fg/80">
            {tr('familyDashboard.viewFullCalendar')} <ChevronRight className="h-3 w-3" />
          </Link>
        </div>

        {/* AI Assistant widget */}
        <div className="rounded-2xl border border-violet-400/25 bg-gradient-to-br from-violet-600/10 to-blue-900/10 p-5">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-brand-text" />
              <h2 className="font-semibold">{tr('familyDashboard.aiAssistant')}</h2>
            </div>
          </div>
          {/* No suggestion is an all-clear only when every source behind one was
              read: an unread calendar or grocery list says so instead, the AI
              home's rule ("nothing needs you" from an unread source is a claim
              nobody checked). Review RV1037-R1-GROCERY-ALLCLEAR. */}
          <p className="mb-4 text-sm text-fg/70">
            {suggestions.length > 0 ? tr('familyDashboard.suggestionsIntro')
              : calendarUnavailable ? tr('homeCalendar.upcomingUnavailable')
              : groceryUnavailable ? tr('familyDashboard.groceryListUnavailable')
              : tr('familyDashboard.allOnTrack')}
          </p>
          {suggestions.length > 0 && (
            <div className="space-y-2.5">
              {suggestions.map(({ icon: Icon, text, cta, href }) => (
                <Link key={text} href={href} className="flex gap-3 rounded-xl bg-surface/40 p-3 transition hover:bg-elevated">
                  <div className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-violet-500/15">
                    <Icon className="h-4 w-4 text-brand-text" />
                  </div>
                  <div>
                    <p className="text-xs leading-5 text-fg/80">{text}</p>
                    <p className="text-xs font-semibold text-brand-text">{cta} →</p>
                  </div>
                </Link>
              ))}
            </div>
          )}
          <Link href="/dashboard/assistant" className="mt-4 flex h-10 w-full items-center justify-center rounded-xl bg-gradient-to-r from-blue-600 to-violet-600 text-sm font-bold text-brand-fg shadow-glow coarse:min-h-11">
            {tr('familyDashboard.askAnything')}
          </Link>
        </div>
      </div>

      {/* Meals this week */}
      <div className="rounded-2xl border border-border bg-surface/40 p-5">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="font-semibold">{tr('familyDashboard.mealsThisWeek')}</h2>
          <Link href="/dashboard/meals" className="text-xs font-semibold text-brand-text">{tr('familyDashboard.viewMealPlan')}</Link>
        </div>
        <div className="grid grid-cols-7 gap-2">
          {DAYS.map((day, i) => {
            const meal = mealMap[i];
            const name = meal?.meal_id ? meal.meal_type : null; // show emoji for any planned meal
            const type = meal?.meal_type ?? 'dinner';
            return (
              <div key={day} className="flex flex-col items-center gap-1.5">
                <Link href="/dashboard/meals"
                  aria-label={tr('familyDashboard.mealsOnDay', { day: fmtDate(addDaysToDayKey(weekStartKey, i), 'EEEE, MMM d') })}
                  className={cn(
                  'flex h-14 w-full flex-col items-center justify-center rounded-xl text-2xl transition hover:bg-elevated',
                  name ? 'bg-elevated' : 'border border-dashed border-border'
                )}>
                  {name ? MEAL_EMOJIS[type] ?? '🍽️' : <Plus className="h-4 w-4 text-muted/40" />}
                </Link>
                <p className="text-[10px] text-muted">{day}</p>
                {name && <p className="line-clamp-2 text-center text-[10px] font-medium leading-tight text-muted">{name}</p>}
              </div>
            );
          })}
        </div>
        <Link href="/dashboard/grocery" className="mt-4 flex items-center gap-2 text-xs text-muted hover:text-fg/80">
          <ShoppingCart className="h-3.5 w-3.5" /> {tr('familyDashboard.addToGroceryList')}
        </Link>
      </div>

      {/* Row 3: Chores Progress + Grocery List */}
      <div className="grid gap-5 lg:grid-cols-2">
        {/* Chores donut */}
        <div className="rounded-2xl border border-border bg-surface/40 p-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-semibold">{tr('familyDashboard.choresProgress')}</h2>
            <Link href="/dashboard/chores" className="text-xs font-semibold text-brand-text">{tr('familyDashboard.viewAll')}</Link>
          </div>
          <div className="flex items-center gap-8">
            <div className="relative h-32 w-32 shrink-0">
              <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90">
                <circle cx="50" cy="50" r={r} fill="none" stroke="rgba(255,255,255,0.06)" strokeWidth="12" />
                <circle cx="50" cy="50" r={r} fill="none" stroke="url(#pg)" strokeWidth="12"
                  strokeDasharray={`${circ * pct / 100} ${circ}`} strokeLinecap="round" />
                <defs>
                  <linearGradient id="pg" x1="0%" y1="0%" x2="100%" y2="0%">
                    <stop offset="0%" stopColor="#7c5dff" /><stop offset="100%" stopColor="#6355e6" />
                  </linearGradient>
                </defs>
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center">
                <span className="text-2xl font-black">{pct}%</span>
                <span className="text-[10px] text-muted">{tr('familyDashboard.completed')}</span>
              </div>
            </div>
            <div className="space-y-3">
              {[
                { color: 'bg-violet-500', label: tr('familyDashboard.completed'), val: done },
                { color: 'bg-yellow-400', label: tr('familyDashboard.progress.inProgress'), val: Math.max(0, total - done - notStarted) },
                { color: 'bg-elevated', label: tr('familyDashboard.progress.remaining'), val: notStarted },
              ].map(({ color, label, val }) => (
                <div key={label} className="flex items-center gap-3">
                  <div className={cn('h-3 w-3 rounded-full', color)} />
                  <div>
                    <p className="text-sm font-bold">{val}</p>
                    <p className="text-xs text-muted">{label}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
          <Link href="/dashboard/chores" className="mt-4 flex items-center gap-1 text-xs text-muted hover:text-fg/80">
            {tr('familyDashboard.viewChores')} <ChevronRight className="h-3 w-3" />
          </Link>
        </div>

        {/* Grocery List */}
        <div className="rounded-2xl border border-border bg-surface/40 p-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-semibold">{tr('familyDashboard.groceryList')}</h2>
            {!groceryUnavailable && (
              <span className="rounded-full bg-violet-500/20 px-2.5 py-0.5 text-xs font-bold text-brand-text">
                {groceryItems?.length ?? 0} items
              </span>
            )}
          </div>
          {groceryUnavailable ? (
            <p role="status" className="py-8 text-center text-sm text-muted">{tr('familyDashboard.groceryListUnavailable')}</p>
          ) : groceryItems && groceryItems.length > 0 ? (
            <ul className="space-y-2.5">
              {groceryItems.map((item) => (
                <li key={item.id} className="flex items-center gap-3 text-sm">
                  <div className="h-4 w-4 rounded border border-border" />
                  <span>{item.name}</span>
                </li>
              ))}
            </ul>
          ) : (
            <div className="flex flex-col items-center justify-center py-8 text-center">
              <ShoppingCart className="h-8 w-8 text-muted/30" />
              <p className="mt-2 text-sm text-muted">{tr('familyDashboard.groceryListIsEmpty')}</p>
              <Link href="/dashboard/grocery" className="mt-2 text-xs font-semibold text-brand-text">{tr('familyDashboard.addItems')}</Link>
            </div>
          )}
          <Link href="/dashboard/grocery" className="mt-4 flex items-center gap-1 text-xs text-muted hover:text-fg/80">
            {tr('familyDashboard.viewFullList')} <ChevronRight className="h-3 w-3" />
          </Link>
        </div>
      </div>

      {/* Row 4: Tasks Due + Recent Activity + Family Members */}
      <div className="grid gap-5 lg:grid-cols-3">
        {/* Tasks due */}
        <div className="rounded-2xl border border-border bg-surface/40 p-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-semibold">{tr('familyDashboard.tasksDue')}</h2>
            <Link href="/dashboard/chores" className="text-xs font-semibold text-brand-text">{tr('familyDashboard.viewAll')}</Link>
          </div>
          {dueTasks && dueTasks.length > 0 ? (
            <ul className="space-y-3">
              {dueTasks.map((t) => {
                // Calendar days on the family's calendar, so 10 PM tonight is
                // today and last Monday is overdue rather than "in -2 days".
                const daysUntil = t.due_at ? daysBetweenDayKeys(todayKey, dayKeyInTz(new Date(t.due_at), timezone)) : null;
                const isToday = daysUntil === 0;
                const isOverdue = daysUntil != null && daysUntil < 0;
                const member = (members ?? []).find((m) => m.id === t.member_id);
                const choreTitle = choreTitleById.get(t.chore_id) ?? 'Task';
                return (
                  <li key={t.id} className="flex items-center gap-3">
                    <div className="h-4 w-4 shrink-0 rounded-full border-2 border-border" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{choreTitle}</p>
                      <p className={cn('text-xs', isToday || isOverdue ? 'font-semibold text-orange-400' : 'text-muted')}>
                        {isOverdue ? tr('todos.overdue') : isToday ? tr('familyDashboard.dueToday') : daysUntil != null ? (daysUntil === 1 ? tr('familyDashboard.dueInOneDay') : tr('familyDashboard.dueInDays', { n: daysUntil })) : tr('familyDashboard.noDueDate')}
                      </p>
                    </div>
                    {member && (
                      <span className={cn('rounded-full px-2 py-0.5 text-xs font-bold text-fg', ACCENT[0])}>
                        {firstName(member.display_name)}
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            <div className="flex flex-col items-center justify-center py-8 text-center">
              <CheckCircle2 className="h-8 w-8 text-emerald-400/30" />
              <p className="mt-2 text-sm text-muted">{tr('familyDashboard.allCaughtUp')}</p>
            </div>
          )}
          <Link href="/dashboard/chores" className="mt-4 flex items-center gap-1 text-xs text-muted hover:text-fg/80">
            {tr('familyDashboard.viewAllTasks')} <ChevronRight className="h-3 w-3" />
          </Link>
        </div>

        {/* Recent Activity */}
        <div className="rounded-2xl border border-border bg-surface/40 p-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-semibold">{tr('familyDashboard.recentActivity')}</h2>
            <Link href="/dashboard/activity" className="text-xs font-semibold text-brand-text">{tr('familyDashboard.viewAll')}</Link>
          </div>
          <ul className="space-y-3">
            {(todayEvents ?? []).slice(0, 3).map((e, i) => (
              <li key={e.occurrenceKey} className="flex items-start gap-3">
                <div className={cn('mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg', ACCENT[i % ACCENT.length] + '/20')}>
                  <Calendar className={cn('h-4 w-4', ['text-emerald-300', 'text-brand-text', 'text-blue-300'][i])} />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm">{e.title} added to calendar</p>
                  <p className="text-xs text-muted">{tr('familyDashboard.today')}</p>
                </div>
              </li>
            ))}
            {(members ?? []).slice(0, 3 - Math.min((todayEvents ?? []).length, 3)).map((m) => (
              <li key={m.id} className="flex items-start gap-3">
                <Avatar name={m.display_name} color={m.color} size={32} className="shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm">{m.display_name} is a member</p>
                  <p className="text-xs text-muted">{tr('familyDashboard.recently')}</p>
                </div>
              </li>
            ))}
            {calendarUnavailable && <li role="status" className="py-6 text-sm text-muted">{tr('homeCalendar.todayUnavailable')}</li>}
            {!calendarUnavailable && ((todayEvents?.length ?? 0) === 0 && (members?.length ?? 0) === 0) && (
              <li className="py-6 text-center text-sm text-muted">{tr('familyDashboard.noRecentActivity')}</li>
            )}
          </ul>
        </div>

        {/* Family Members */}
        <div className="rounded-2xl border border-border bg-surface/40 p-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-semibold">{tr('familyDashboard.familyMembers')}</h2>
            {isAdmin(ctx.active.role) && (
              <Link href="/dashboard/settings#members" className="text-xs font-semibold text-brand-text">{tr('familyDashboard.manage')}</Link>
            )}
          </div>
          <ul className="space-y-2.5">
            {(members ?? []).map((m) => (
              <li key={m.id} className="flex items-center gap-3">
                <Avatar name={m.display_name} color={m.color} size={32} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold">{m.display_name}</p>
                  <p className="text-xs capitalize text-muted">
                    {m.role === 'parent' ? 'Admin' : m.role}
                  </p>
                </div>
              </li>
            ))}
          </ul>
          {isAdmin(ctx.active.role) && (
            <Link href="/dashboard/settings#members" className="mt-4 flex items-center gap-2 text-xs font-medium text-brand-text hover:text-violet-200">
              <Users className="h-3.5 w-3.5" /> {tr('familyDashboard.inviteAFamilyMember')}
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}
