import Link from 'next/link';
import {
  Award, Bell, Calendar, CheckCircle2, ChevronRight, ClipboardCheck,
  Gift, LayoutDashboard, ListChecks, Sparkles, Star, Trophy, Users,
} from 'lucide-react';
import { createServer } from '@/lib/supabase/server';
import { settleAll } from '@/lib/supabase/settle';
import { isManager, roleLabel } from '@/lib/constants/roles';
import { personalDashboardLabel } from '@/lib/constants/dashboards';
import { navLabel } from '@/lib/i18n/nav-label';
import { roleGreeting, roleSurface } from '@/lib/ui/role-surface';
import { dayPhase } from '@/lib/home/time-of-day';
import type { UserContext } from '@/lib/supabase/auth';
import { Avatar } from '@/components/ui/avatar';
import { DashboardWeather } from '@/components/dashboard/dashboard-weather';
import { createFormat } from '@/lib/utils/format';
import { cn } from '@/lib/utils/cn';
import { getLocaleContext, getTranslations } from '@/lib/i18n/server';
import { dayKeyInTz, zonedDayBoundsMs, addDaysToDayKey, weekStartDayKey, scopeFromUserContext } from '@/lib/services/scope';
import { readCompleteCalendarOccurrences, projectCalendarOccurrences } from '@/lib/services/calendar/search-occurrences';
import { CALENDAR_SOURCE_ARCHIVE_ENABLED } from '@/lib/calendar/source-capability';
import { readAllByIdAsQuery } from '@/lib/supabase/read-all';
import { computeBalances } from '@/lib/rewards/points';

const ACCENT = ['bg-violet-500', 'bg-emerald-500', 'bg-orange-500', 'bg-rose-500', 'bg-blue-500', 'bg-teal-500'];

// Every bound below is the FAMILY's, not the host's.
//
// `setHours(0, 0, 0, 0)` is the server's midnight, which on a UTC host is 17:00
// in California and 11:00 the same morning in Sydney. This dashboard's "today" and
// "next 14 days" hung off it, so a household opening it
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
    in7: new Date(zonedDayBoundsMs(addDaysToDayKey(todayKey, 7), tz).start),
    in14: new Date(zonedDayBoundsMs(addDaysToDayKey(todayKey, 14), tz).start),
    weekStart: new Date(zonedDayBoundsMs(weekStartKey, tz).start),
    weekEnd: new Date(zonedDayBoundsMs(addDaysToDayKey(weekStartKey, 7), tz).start),
  };
}

function StatCard({ href, label, value, icon: Icon, bg }: {
  href: string; label: string; value: number | string;
  icon: React.ComponentType<{ className?: string }>; bg: string;
}) {
  return (
    <Link href={href} className="flex items-center gap-3 rounded-2xl border border-border bg-surface/40 p-5 transition hover:bg-elevated">
      <div className={cn('grid h-11 w-11 shrink-0 place-items-center rounded-xl', bg)}>
        <Icon className="h-5 w-5 text-fg" />
      </div>
      <div className="min-w-0">
        <p className="text-2xl font-bold leading-none">{value}</p>
        <p className="mt-0.5 truncate text-xs text-muted">{label}</p>
      </div>
    </Link>
  );
}

export async function PersonalDashboard({ ctx }: { ctx: UserContext }) {
  const tr = await getTranslations();
  // A SERVER component, so the locale comes from the request rather than from a
  // hook — useLocale() here is a build error, which is how this was caught.
  const { locale } = await getLocaleContext();
  // A formatter bound to the FAMILY's zone: the bare `fmtTime` and the
  // `toLocaleDateString(locale.code, …)` / `d.getDate()` badge rendered each
  // event's clock and day in the host's zone.
  const { fmtTime, fmtDate } = createFormat(locale.code, undefined, ctx.active.family.timezone || 'UTC');
  const familyId = ctx.active.familyId;
  const role = ctx.active.role;
  const me = ctx.active.member;
  const myMemberId = me.id;
  const manager = isManager(role);
  const isKid = role === 'child' || role === 'teen';
  const supabase = await createServer();
  const { start, end, in14 } = dayBounds(ctx.active.family.timezone || 'UTC');
  const calendarRead = CALENDAR_SOURCE_ARCHIVE_ENABLED ? Promise.resolve(null)
    : readCompleteCalendarOccurrences(scopeFromUserContext(ctx, supabase, { tz: ctx.active.family.timezone ?? '' }), {
      from: start.toISOString(), to: in14.toISOString(),
    });

  const [
    { data: myChores },
    { data: myEarned, error: myEarnedError },
    { data: mySpent, error: mySpentError },
    { count: myOpenCount },
    { count: myDoneCount },
    calendarRes,
    { data: members },
  ] = await settleAll([
    // My open / in-progress / submitted chores
    supabase.from('chore_assignments')
      .select('id, due_at, status, chore_id')
      .eq('family_id', familyId).eq('member_id', myMemberId)
      .in('status', ['todo', 'in_progress', 'submitted'])
      .order('due_at', { nullsFirst: false }).limit(8),
    // My points ledger, read whole: what I earned (APPROVED assignments — the
    // set lib/rewards/points and 0439's guard count) and what I spent (approved
    // or fulfilled redemptions). "Points to spend" used to be lifetime earned
    // over 500 rows of approved-or-'done', with redemptions never read — so a
    // child who had just spent 100 points was told they still had 100.
    // Paged on the id, not on offsets (readAllById): these are summed, and an
    // offset read repeats a row when one is written between its pages.
    readAllByIdAsQuery<{ id: string; member_id: string; status: string; points_awarded: number | null }>((after, limit) => {
      let q = supabase.from('chore_assignments')
        .select('id, member_id, status, points_awarded')
        .eq('family_id', familyId).eq('member_id', myMemberId).eq('status', 'approved');
      if (after) q = q.gt('id', after);
      return q.order('id').limit(limit);
    }, { max: 50_000 }),
    readAllByIdAsQuery<{ id: string; member_id: string; status: 'requested' | 'approved' | 'fulfilled' | 'rejected'; cost_points: number }>((after, limit) => {
      let q = supabase.from('reward_redemptions')
        .select('id, member_id, status, cost_points')
        .eq('family_id', familyId).eq('member_id', myMemberId).in('status', ['approved', 'fulfilled']);
      if (after) q = q.gt('id', after);
      return q.order('id').limit(limit);
    }, { max: 50_000 }),
    supabase.from('chore_assignments').select('id', { count: 'exact', head: true })
      .eq('family_id', familyId).eq('member_id', myMemberId).in('status', ['todo', 'in_progress']),
    supabase.from('chore_assignments').select('id', { count: 'exact', head: true })
      .eq('family_id', familyId).eq('member_id', myMemberId).in('status', ['approved', 'done']),
    calendarRead,
    supabase.from('family_members').select('id, display_name, color, role')
      .eq('family_id', familyId).eq('is_active', true).order('created_at'),
  ]);
  const calendarData = calendarRes && 'ok' in calendarRes && calendarRes.ok ? calendarRes.data : null;
  const calendarUnavailable = calendarData === null;
  // Qualify the authorized family domain before selecting my own/shared view.
  // The projector orders household DATE starts and timed instants together.
  const calendarEvents = calendarData ? projectCalendarOccurrences(calendarData.occurrences).events
    .filter(event => event.assignee_id === null || event.assignee_id === myMemberId) : [];
  const timezone = ctx.active.family.timezone || 'UTC';
  const todayKey = dayKeyInTz(start, timezone), tomorrowKey = dayKeyInTz(end, timezone), horizonKey = dayKeyInTz(in14, timezone);
  const todayCalendarEvents = calendarEvents.filter(event => event.all_day
    ? event.startDate === todayKey
    : Date.parse(event.starts_at) >= start.getTime() && Date.parse(event.starts_at) < end.getTime());
  const upcomingCalendarEvents = calendarEvents.filter(event => event.all_day
    ? event.startDate !== null && event.startDate >= tomorrowKey && event.startDate <= horizonKey
    : Date.parse(event.starts_at) >= end.getTime() && Date.parse(event.starts_at) <= in14.getTime());
  const todayEvents = todayCalendarEvents.slice(0, 8);
  const upcomingEvents = upcomingCalendarEvents.slice(0, 5);

  // Manager-only: chores submitted by anyone, awaiting approval.
  const { data: pendingApprovals } = manager
    ? await supabase.from('chore_assignments')
        .select('id, member_id, chore_id, submitted_at')
        .eq('family_id', familyId).eq('status', 'submitted')
        .order('submitted_at', { nullsFirst: false }).limit(6)
    : { data: [] as { id: string; member_id: string; chore_id: string; submitted_at: string | null }[] };

  // Kid-only: rewards they could redeem with their points.
  const { data: rewards } = isKid
    ? await supabase.from('rewards')
        .select('id, title, cost_points')
        .eq('family_id', familyId).is('redeemed_by', null)
        .order('cost_points').limit(5)
    : { data: [] as { id: string; title: string; cost_points: number }[] };

  // Resolve chore titles for every assignment we display.
  const choreIds = [...new Set([
    ...(myChores ?? []).map((c) => c.chore_id),
    ...(pendingApprovals ?? []).map((c) => c.chore_id),
  ])];
  const { data: chores } = choreIds.length
    ? await supabase.from('chores').select('id, title, points').in('id', choreIds)
    : { data: [] as { id: string; title: string; points: number }[] };
  const choreById = new Map((chores ?? []).map((c) => [c.id, c]));
  const memberById = new Map((members ?? []).map((m) => [m.id, m]));

  // computeBalances is the rewards page's arithmetic and 0439's: earned from
  // approved chores, less approved or fulfilled redemptions. A ledger that
  // could not be read is shown as unknown and nothing reads as affordable.
  const ledgerRead = !myEarnedError && !mySpentError && myEarned !== null && mySpent !== null;
  const [myBalance] = computeBalances([myMemberId], myEarned ?? [], mySpent ?? []);
  const myPoints: number | null = ledgerRead ? myBalance.earned : null;
  const pointsToSpend: number | null = ledgerRead ? myBalance.available : null;
  const openCount = myOpenCount ?? 0;
  const doneCount = myDoneCount ?? 0;

  // Role-tailored greeting (Friction #8): parents get a formal line, adults a
  // casual one, kids a warm emoji greeting — same treatment as Home, now on the
  // personal dashboard too.
  // Empty when there is no name: roleGreeting says "there" in the reader's language.
  const firstName = (me.display_name?.trim() || '').split(' ')[0];
  const greeting = roleGreeting(role, firstName, dayPhase(new Date(), ctx.active.family.timezone || 'UTC'), tr);
  const showWave = roleSurface(role).tone !== 'kid'; // kid greetings already carry an emoji

  const statusTone: Record<string, string> = {
    todo: 'text-muted',
    in_progress: 'text-blue-400',
    submitted: 'text-amber-400',
  };
  const statusLabel: Record<string, string> = {
    todo: 'To do',
    in_progress: 'In progress',
    submitted: 'Awaiting approval',
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Avatar name={me.display_name} color={me.color} size={48} />
          <div>
            <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
              {greeting}{showWave && <span> 👋</span>}
            </h1>
            <p className="mt-0.5 text-sm text-muted">
              {navLabel(tr, personalDashboardLabel(role))} · <span className="capitalize">{roleLabel(tr, role)}</span>
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <DashboardWeather />
          <Link
            href="/dashboard?view=family"
            className="inline-flex items-center gap-2 rounded-xl border border-border bg-surface/40 px-3 py-2 text-sm font-medium text-muted transition hover:bg-elevated hover:text-fg"
          >
            <LayoutDashboard className="h-4 w-4" /> {tr('personalDashboard.familyDashboard')}
          </Link>
        </div>
      </div>

      {/* Stat cards — role aware */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard href="/dashboard/chores" label={tr('personalDashboard.myOpenTasks')} value={openCount} icon={ListChecks} bg="bg-violet-600" />
        <StatCard href="/dashboard/calendar" label={tr('personalDashboard.myEventsToday')} value={calendarUnavailable ? '—' : todayCalendarEvents.length} icon={Calendar} bg="bg-blue-600" />
        {isKid ? (
          <>
            <StatCard href="/dashboard/chores" label={tr('personalDashboard.pointsEarned')} value={myPoints ?? '—'} icon={Star} bg="bg-amber-500" />
            <StatCard href="/dashboard/chores" label={tr('personalDashboard.tasksDone')} value={doneCount} icon={Trophy} bg="bg-emerald-600" />
          </>
        ) : manager ? (
          <>
            <StatCard href="/dashboard/chores" label={tr('personalDashboard.needsApproval')} value={pendingApprovals?.length ?? 0} icon={ClipboardCheck} bg="bg-amber-500" />
            <StatCard href="/dashboard/settings#members" label={tr('personalDashboard.familyMembers')} value={members?.length ?? 0} icon={Users} bg="bg-emerald-600" />
          </>
        ) : (
          <>
            <StatCard href="/dashboard/chores" label={tr('personalDashboard.tasksDone')} value={doneCount} icon={CheckCircle2} bg="bg-emerald-600" />
            <StatCard href="/dashboard/calendar" label={tr('personalDashboard.comingUp')} value={calendarUnavailable ? '—' : upcomingCalendarEvents.length} icon={Bell} bg="bg-amber-500" />
          </>
        )}
      </div>

      {/* Row: My Day | My Tasks | (Approvals | Rewards | Coming up) */}
      <div className="grid gap-5 lg:grid-cols-3">
        {/* My Day */}
        <div className="rounded-2xl border border-border bg-surface/40 p-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-semibold">{tr('personalDashboard.myDay')}</h2>
            <Link href="/dashboard/calendar" className="text-xs font-semibold text-brand-text">{tr('personalDashboard.calendar')}</Link>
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
                  {e.assignee_id === myMemberId && (
                    <span className="rounded-full bg-brand/15 px-2 py-0.5 text-[10px] font-bold text-brand-text">{tr('personalDashboard.mine')}</span>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <div className="flex flex-col items-center justify-center py-10 text-center">
              <Calendar className="h-8 w-8 text-muted/30" />
              <p className="mt-2 text-sm text-muted">{tr('personalDashboard.nothingOnYourScheduleToday')}</p>
            </div>
          )}
        </div>

        {/* My Tasks */}
        <div className="rounded-2xl border border-border bg-surface/40 p-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-semibold">{isKid ? 'My Chores' : 'My Tasks'}</h2>
            <Link href="/dashboard/chores" className="text-xs font-semibold text-brand-text">{tr('personalDashboard.viewAll')}</Link>
          </div>
          {myChores && myChores.length > 0 ? (
            <ul className="space-y-3">
              {myChores.map((t) => {
                const chore = choreById.get(t.chore_id);
                // The FAMILY's day: comparing UTC dates marked a chore due this
                // evening (already tomorrow in UTC) as not today outside UTC.
                const isToday = t.due_at ? dayKeyInTz(new Date(t.due_at), timezone) === todayKey : false;
                return (
                  <li key={t.id} className="flex items-center gap-3">
                    <div className="h-4 w-4 shrink-0 rounded-full border-2 border-border" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{chore?.title ?? 'Task'}</p>
                      <p className={cn('text-xs', isToday ? 'font-semibold text-orange-400' : statusTone[t.status] ?? 'text-muted')}>
                        {isToday ? 'Due today' : statusLabel[t.status] ?? t.status}
                      </p>
                    </div>
                    {isKid && chore?.points ? (
                      <span className="flex items-center gap-0.5 rounded-full bg-amber-500/15 px-2 py-0.5 text-xs font-bold text-amber-400">
                        <Star className="h-3 w-3" /> {chore.points}
                      </span>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          ) : (
            <div className="flex flex-col items-center justify-center py-10 text-center">
              <CheckCircle2 className="h-8 w-8 text-emerald-400/30" />
              <p className="mt-2 text-sm text-muted">{isKid ? 'No chores — nice work!' : 'All caught up!'}</p>
            </div>
          )}
        </div>

        {/* Third column: manager approvals / kid rewards / coming-up */}
        {manager ? (
          <div className="rounded-2xl border border-amber-400/25 bg-amber-500/5 p-5">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="flex items-center gap-2 font-semibold">
                <ClipboardCheck className="h-4 w-4 text-amber-400" /> {tr('personalDashboard.needsYourApproval')}
              </h2>
              <Link href="/dashboard/chores" className="text-xs font-semibold text-brand-text">{tr('personalDashboard.review')}</Link>
            </div>
            {pendingApprovals && pendingApprovals.length > 0 ? (
              <ul className="space-y-3">
                {pendingApprovals.map((a) => {
                  const member = memberById.get(a.member_id);
                  const chore = choreById.get(a.chore_id);
                  return (
                    <li key={a.id} className="flex items-center gap-3">
                      {member && <Avatar name={member.display_name} color={member.color} size={28} />}
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{chore?.title ?? 'Task'}</p>
                        <p className="truncate text-xs text-muted">{member?.display_name ?? 'Member'} submitted</p>
                      </div>
                      <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-400">{tr('personalDashboard.review')}</span>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <div className="flex flex-col items-center justify-center py-10 text-center">
                <CheckCircle2 className="h-8 w-8 text-emerald-400/30" />
                <p className="mt-2 text-sm text-muted">{tr('personalDashboard.nothingWaitingOnYou')}</p>
              </div>
            )}
          </div>
        ) : isKid ? (
          <div className="rounded-2xl border border-violet-400/25 bg-gradient-to-br from-violet-600/10 to-blue-900/10 p-5">
            <div className="mb-2 flex items-center justify-between">
              <h2 className="flex items-center gap-2 font-semibold">
                <Gift className="h-4 w-4 text-brand-text" /> {tr('personalDashboard.myRewards')}
              </h2>
              <Link href="/dashboard/chores" className="text-xs font-semibold text-brand-text">{tr('personalDashboard.chores')}</Link>
            </div>
            <div className="mb-4 flex items-center gap-2 rounded-xl bg-surface/40 p-3">
              <Award className="h-5 w-5 text-amber-400" />
              <p className="text-sm">{tr('personalDashboard.youHave')} <span className="font-bold text-amber-400">{pointsToSpend ?? '—'}</span> {tr('personalDashboard.pointsToSpend')}</p>
            </div>
            {rewards && rewards.length > 0 ? (
              <ul className="space-y-2.5">
                {rewards.map((rw) => {
                  const affordable = pointsToSpend !== null && pointsToSpend >= rw.cost_points;
                  return (
                    <li key={rw.id} className="flex items-center gap-3 rounded-xl bg-surface/40 p-3">
                      <Star className={cn('h-4 w-4', affordable ? 'text-amber-400' : 'text-muted/40')} />
                      <p className="min-w-0 flex-1 truncate text-sm">{rw.title}</p>
                      <span className={cn('rounded-full px-2 py-0.5 text-xs font-bold', affordable ? 'bg-emerald-500/15 text-emerald-400' : 'bg-surface/50 text-muted')}>
                        {rw.cost_points} pts
                      </span>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="py-6 text-center text-sm text-muted">{tr('personalDashboard.noRewardsSetUpYet')}</p>
            )}
          </div>
        ) : (
          <div className="rounded-2xl border border-border bg-surface/40 p-5">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="font-semibold">{tr('personalDashboard.comingUp')}</h2>
              <Link href="/dashboard/calendar" className="text-xs font-semibold text-brand-text">{tr('personalDashboard.viewAll')}</Link>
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
                <p className="mt-2 text-sm text-muted">{tr('personalDashboard.nothingComingUp')}</p>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Quick actions */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          { href: '/dashboard/chores', label: isKid ? 'My Chores' : 'Tasks & Chores', icon: ListChecks, bg: 'bg-violet-600' },
          { href: '/dashboard/calendar', label: 'My Calendar', icon: Calendar, bg: 'bg-blue-600' },
          { href: '/dashboard/assistant', label: 'AI Assistant', icon: Sparkles, bg: 'bg-emerald-600' },
          { href: '/dashboard?view=family', label: 'Family Dashboard', icon: LayoutDashboard, bg: 'bg-rose-500' },
        ].map((t) => (
          <Link key={t.label} href={t.href} className="group flex items-center gap-3 rounded-2xl border border-border bg-surface/40 p-4 transition hover:bg-elevated">
            <div className={cn('grid h-10 w-10 shrink-0 place-items-center rounded-xl', t.bg)}>
              <t.icon className="h-5 w-5 text-fg" />
            </div>
            <p className="min-w-0 truncate text-sm font-semibold">{t.label}</p>
            <ChevronRight className="ml-auto h-4 w-4 shrink-0 text-muted" />
          </Link>
        ))}
      </div>
    </div>
  );
}
