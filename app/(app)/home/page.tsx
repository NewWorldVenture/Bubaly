import type { Metadata } from 'next';
import { BotFirstHome } from '@/components/dashboard/bot-first-home';
import { resolveFeatureEntitlement } from '@/lib/server/feature-entitlement';
import { BOT_FIRST_ASSISTANT_ROUTE, BOT_FIRST_HOME_ENABLED, shouldShowBotFirstHome } from '@/lib/dashboard/bot-first-home';
import { FamilyMediaImg } from '@/components/media/family-media-img';
import Link from 'next/link';
import {
  Plus, Calendar as CalendarIcon, CheckSquare, UtensilsCrossed, MoreHorizontal,
  ChevronRight, Clock, ListChecks, CalendarDays, ChefHat, ClipboardCheck,
  DollarSign, Image as ImageIcon, MessageCircle, Check, Sparkles, Rocket, ArrowRight,
} from 'lucide-react';
import { requireUserContext } from '@/lib/supabase/auth';
import { createServer, createServiceClient } from '@/lib/supabase/server';
import { settle, settleAll } from '@/lib/supabase/settle';
import { getOnboardingProgress, resolveCompleteness } from '@/lib/server/onboarding-progress';
import { isManager } from '@/lib/constants/roles';
import { readsHouseholdMoney } from '@/lib/finance/household-money';
import { periodWindow } from '@/lib/finance/budget-periods';
import { readAllByIdAsQuery } from '@/lib/supabase/read-all';
import { Avatar } from '@/components/ui/avatar';
import { cn } from '@/lib/utils/cn';
import { firstName } from '@/lib/utils/format';
import { createFormat } from '@/lib/utils/format';
import { translate } from '@/lib/i18n/messages';
import { familyScore } from '@/lib/home/family-score';
import { HomeMomentCard } from '@/components/moments/home-moment-card';
import { OnThisDayCard } from '@/components/memories/on-this-day-card';
import { TimeOfDayFocus } from '@/components/home/time-of-day-focus';
import { AskBar } from '@/components/home/ask-bar';
import { NeedsAttention } from '@/components/concierge/needs-attention';
import { WorkingOn } from '@/components/concierge/working-on';
import { CompletedByBubaly } from '@/components/concierge/completed-by-bubaly';
import {
  buildToday, workingRunsFrom, WORKING_RUN_STATES,
  type TodayChoreRow, type TodayEventRow, type TodayReminderRow, type TodayTodoRow,
  type WorkingRunRow, type WorkingStepRow,
} from '@/lib/home/today';
import { loadCompletedByBubaly } from '@/lib/home/completed';
import { buildHomeNeeds } from '@/lib/home/needs-build';
import { needsHeadline, summarizeNeeds, topNeeds } from '@/lib/home/needs-attention';
import type { AwaitingRunRow, ParentApprovalRow, RecommendationRow } from '@/lib/home/needs-sources';
import { listPending } from '@/lib/services/approvals';
import { suggestionReminderKey, suggestionSourceTag } from '@/lib/services/autopilot';
import { readVisibleReminders, reminderCardsReader } from '@/lib/autopilot/reminder-cards';
import { dayKeyInTz, scopeFromUserContext, zonedDayBoundsMs } from '@/lib/services/scope';
import { loadScheduleIntelligence } from '@/lib/schedule/intelligence-server';
import { TimeSavedBanner } from '@/components/metric/time-saved-banner';
import { loadTimeSaved } from '@/lib/metric/time-saved-server';
import { loadFamilyValue } from '@/lib/metric/value-server';
import { FamilyValueComparison } from '@/components/billing/family-value-comparison';
import { dayPhase } from '@/lib/home/time-of-day';
import { roleGreeting, roleSurface } from '@/lib/ui/role-surface';
import { ReferralHomeCard } from '@/components/referrals/referral-home-card';
import { getReferralConfigResult } from '@/lib/referrals/server';
import { REFERRAL_HOME_CARD_DISMISSED_KEY } from '@/lib/referrals/core';
import {
  summarizeMonthFinances, usd as usdIn, memberTagline, weekStrip, type HomeTxn,
} from '@/lib/home/home-data';
import { pickFirstThing, type FirstThing } from '@/lib/outcomes/launcher';
import { DoOneThingCard } from '@/components/outcomes/do-one-thing-card';
import { OutcomesStrip } from '@/components/outcomes/outcomes-strip';
import { countFromResult, countMatchingResult } from '@/lib/outcomes/discovery';
import { FIRST_VALUE_MILESTONE } from '@/lib/analytics/activation';
import { birthdayCountdown } from '@/lib/moments/birthdays';
import { getLocaleContext, getTranslations } from '@/lib/i18n/server';
import { WidgetBoundary } from '@/components/ui/widget-boundary';
import { LinkAccountsPrompt } from '@/components/linked-accounts/link-accounts-prompt';
import { instantCalendarBounds } from '@/lib/briefing/calendar-window';
import { type CalendarDisplayOccurrence, readDisplayCalendarOccurrences } from '@/lib/calendar/display-occurrences';
import { calendarConsumerKey, projectCalendarDay, projectCalendarWindow } from '@/lib/calendar/consumer-spans';
import { readOnOpenGroceryLists } from '@/lib/services/groceries';
import { BubalyHome } from '@/components/bubaly-home/bubaly-home';
import { loadBubalyHome } from '@/lib/bubaly-home/load';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t('navLabel.home') };
}
export const dynamic = 'force-dynamic';

/** A real ceiling on the month the Family Finances card sums: past it, a failed read, never a smaller total. */
const MONTH_TXN_MAX = 50_000;

// ── Small shared UI ───────────────────────────────────────────────────────────
function Card({ children, className }: { children: React.ReactNode; className?: string }) {
  return <section className={cn('flex flex-col rounded-2xl border border-border bg-surface/40 p-5', className)}>{children}</section>;
}

function CardHead({ icon: Icon, title, href, action }: { icon: React.ComponentType<{ className?: string }>; title: string; href?: string; action?: string }) {
  return (
    <div className="mb-4 flex items-center justify-between">
      <div className="flex items-center gap-2">
        <Icon className="h-4 w-4 text-brand-text" />
        <h2 className="text-sm font-bold">{title}</h2>
      </div>
      {href && (
        <Link href={href} className="flex items-center gap-0.5 text-xs font-semibold text-brand-text hover:underline">
          {action ?? 'View all'} <ChevronRight className="h-3.5 w-3.5" />
        </Link>
      )}
    </div>
  );
}

function EmptyRow({ children }: { children: React.ReactNode }) {
  return <p className="py-6 text-center text-xs text-muted">{children}</p>;
}

// A circular progress ring (SVG) used by the Family Score widget.
function Ring({ value, size = 92, stroke = 8, children }: { value: number; size?: number; stroke?: number; children: React.ReactNode }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const pct = Math.max(0, Math.min(100, value));
  const dash = (pct / 100) * c;
  const color = pct >= 80 ? 'text-emerald-400' : pct >= 60 ? 'text-amber-400' : 'text-rose-400';
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} strokeWidth={stroke} className="fill-none stroke-white/10" />
        <circle
          cx={size / 2} cy={size / 2} r={r} strokeWidth={stroke} strokeLinecap="round"
          className={cn('fill-none transition-all', color)} stroke="currentColor"
          strokeDasharray={`${dash} ${c - dash}`}
        />
      </svg>
      <div className="absolute inset-0 grid place-items-center text-center">{children}</div>
    </div>
  );
}

// A two-slice income/expense donut with the remaining balance in the center.
async function FinanceDonut({ income, expenses, remaining, size = 124, stroke = 14 }: { income: number; expenses: number; remaining: number; size?: number; stroke?: number }) {
  const i18nT = await getTranslations();
  // Money follows the reader; the currency stays the money's own.
  const { locale } = await getLocaleContext();
  const usd = (amount: number) => usdIn(amount, locale.code);
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const total = Math.max(income, income + Math.max(0, -remaining), 1);
  const expSeg = Math.min(1, expenses / (income > 0 ? income : Math.max(expenses, 1)));
  const expDash = expSeg * c;
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90" aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} strokeWidth={stroke} className="fill-none stroke-emerald-400/80" />
        <circle
          cx={size / 2} cy={size / 2} r={r} strokeWidth={stroke}
          className="fill-none stroke-rose-400/80" strokeDasharray={`${expDash} ${c - expDash}`}
        />
      </svg>
      <div className="absolute inset-0 grid place-items-center text-center">
        <div>
          <p className="text-[10px] text-muted">{i18nT('home.remaining')}</p>
          <p className="text-sm font-black">{usd(remaining)}</p>
        </div>
      </div>
      <span className="sr-only">Income {usd(income)}, expenses {usd(expenses)}, total {usd(total)}</span>
    </div>
  );
}

// ── Top action buttons ────────────────────────────────────────────────────────
const ACTIONS = [
  { href: '/capture', label: 'Add', icon: Plus, primary: true },
  { href: '/dashboard/calendar', label: 'Calendar', icon: CalendarIcon },
  { href: '/dashboard/todos', label: 'Task', icon: CheckSquare },
  { href: '/dashboard/meals', label: 'Meal', icon: UtensilsCrossed },
  { href: '/dashboard/more', label: 'More', icon: MoreHorizontal },
];

type Member = { id: string; display_name: string; color: string | null; role: string; birthday: string | null; user_id: string | null };

type HomePageProps = { searchParams: Promise<{ view?: string | string[] }> };

/** `/home?view=classic`: the dashboard below, kept unchanged while the Bubaly Bot home settles in. */
const CLASSIC_VIEW = 'classic';

/**
 * /home. Every role lands on the Bubaly Bot home (components/bubaly-home,
 * data from lib/bubaly-home/load.ts): a conversation first, with what needs
 * you, today and the family around it. `?view=classic` renders `HomePage`
 * below exactly as before.
 *
 * Next always passes `searchParams`, so a call with no props is a direct
 * render, which is how this page's own tests drive it (they import the
 * default export and call it bare). Those tests were written against the
 * classic page and still describe it, so a bare call answers with it rather
 * than with a page they never meant to test.
 */
function HomeRoute(): Promise<React.JSX.Element>;
function HomeRoute(props: HomePageProps): Promise<React.JSX.Element>;
async function HomeRoute(props?: Partial<HomePageProps>): Promise<React.JSX.Element> {
  if (!props?.searchParams) return HomePage();
  const { view } = await props.searchParams;
  if ((Array.isArray(view) ? view[0] : view) === CLASSIC_VIEW) return HomePage({ searchParams: props.searchParams });
  return <BubalyHome data={await loadBubalyHome()} />;
}

// Existing direct render tests call this without Next's request props.
function HomePage(): Promise<React.JSX.Element>;
function HomePage(props: HomePageProps): Promise<React.JSX.Element>;
async function HomePage({ searchParams }: Partial<HomePageProps> = {}) {
  // One call, two names: `i18nT` and `tr` were two awaits on the same function,
  // so the page paid for the identical resolution twice before it had a
  // session. Audit C4-S4-07.
  // The locale is read with it, in the same wait — and `messages` with it, so
  // (`catalogue`) the family-timezone formatter below is built without a round of its own
  // (merge with main, Audit C1-S9-89; held by home-page-does-not-serialise-its-reads).
  const [i18nT, { locale, messages: catalogue }] = await Promise.all([getTranslations(), getLocaleContext()]);
  const usd = (amount: number) => usdIn(amount, locale.code);
  const tr = i18nT;
  const ctx = await requireUserContext();
  const familyId = ctx.active.familyId;
  const supabase = await createServer();

  if (BOT_FIRST_HOME_ENABLED && await shouldShowBotFirstHome({
    enabled: BOT_FIRST_HOME_ENABLED,
    requestedView: (await searchParams)?.view,
    role: ctx.active.role,
    preferenceKnown: true,
    checkAssistantAccess: async () =>
      (await resolveFeatureEntitlement(supabase, familyId, BOT_FIRST_ASSISTANT_ROUTE)).allowed,
  })) return <BotFirstHome legacyBase="/home" />;

  const now = new Date();
  // The family's own day, not the server's: the Today section and its reads
  // resolve "today" in the family timezone.
  const tz = ctx.active.family.timezone || 'UTC';
  // And so do the times PRINTED on them. This call sat above `tz` and took no
  // zone, so the page picked the right events with `tz` and then rendered each
  // one's clock in the server's zone — 15:00 in Los Angeles reaching a family as
  // "10:00 PM". Bound here, after `tz` exists, because that is the whole fix.
  // `getFormat(tz)` is exactly this over a second `getLocaleContext()`; built
  // from the one already read above, it costs no await.
  const { fmtTime, fmtDate, fmtMoney } = createFormat(locale.code, (key, params) => translate(catalogue, key, params), tz);
  const todayKey = dayKeyInTz(now, tz);
  const dayBounds = zonedDayBoundsMs(todayKey, tz);
  const todayStart = new Date(dayBounds.start);
  const todayEnd = new Date(dayBounds.end);
  const todayIso = todayKey;
  const week = weekStrip(todayKey);
  const weekStartIso = week[0].date;
  const weekEndIso = week[6].date;
  // The first of the month in the FAMILY's zone. `now.getFullYear()/getMonth()`
  // are the host's, so for a household west of UTC the month rolled over on the
  // last afternoon of the previous one, and "this month" spent a few hours
  // reporting the wrong month's finances.
  const monthStart = new Date(zonedDayBoundsMs(`${todayKey.slice(0, 7)}-01`, tz).start);
  // The family's month as day keys, both ends: what the Family Finances card sums.
  const thisMonth = periodWindow('monthly', todayKey);

  const [
    { data: members, count: memberCount, error: membersError },
    { data: todayEvents, count: todayEventsCount, error: todayEventsError },
    { data: upcomingEvents, error: upcomingEventsError },
    { data: tasks, error: tasksError },
    { data: choreRows, error: choreRowsError },
    { data: dinnerPlans },
    { data: txns, error: txnsError },
    { data: photos },
    { data: messages },
    { count: choresToday, error: choresTodayError },
    { count: choresDone, error: choresDoneError },
    { count: tasksOverdue, error: tasksOverdueError },
    { count: overdueReminders, error: overdueRemindersError },
    { count: openGrocery, error: groceryError },
  ] = await settleAll([
    supabase.from('family_members').select('id, display_name, color, role, birthday, user_id', { count: 'exact' })
      .eq('family_id', familyId).eq('is_active', true).order('created_at').limit(12),
    // Series included: a weekly practice is on Today every week, not only the
    // week it was created, and `count` is every occurrence while the list shows
    // eight (lib/calendar/occurrences.ts).
    readDisplayCalendarOccurrences(supabase, familyId, instantCalendarBounds(todayStart.toISOString(), new Date(todayEnd.getTime() - 1).toISOString(), tz), tz,
      { overlap: true }),
    readDisplayCalendarOccurrences(supabase, familyId, instantCalendarBounds(todayEnd.toISOString(), new Date(Date.now() + 30 * 86400000).toISOString(), tz), tz,
      { overlap: true }),
    supabase.from('todo_items').select('id, title, due_date, is_done, assigned_to_id')
      .eq('family_id', familyId).eq('is_done', false).order('due_date', { ascending: true, nullsFirst: false }).limit(6),
    supabase.from('chore_assignments').select('id, status, member_id, chore_id, due_at')
      .eq('family_id', familyId).in('status', ['todo', 'in_progress', 'submitted', 'approved'])
      .order('created_at', { ascending: false }).limit(6),
    supabase.from('meal_plans').select('plan_date, meal_id, meal_type')
      .eq('family_id', familyId).eq('meal_type', 'dinner').gte('plan_date', weekStartIso).lte('plan_date', weekEndIso),
    // The household's spending is a parent's or adult's (the held 0514): the
    // Family Finances card is theirs, and nobody else's session asks for it.
    //
    // The card SUMS this read, so it is the whole month: both ends (next month's
    // scheduled rent is not this month's), paged on the id past PostgREST's
    // 1,000-row cap (`.limit(1000)` was that cap, silently), and a month past the
    // ceiling is an error the card shows, not a smaller total.
    readsHouseholdMoney(ctx.active.role)
      ? readAllByIdAsQuery<HomeTxn & { id: string }>((after, limit) => {
        // `date` is a DATE column: the family's month as day keys.
        // `isoDate(monthStart)` re-read the family's midnight instant in the host's
        // calendar, which east of Greenwich is the last day of the previous month.
        let query = supabase.from('transactions').select('id, type, amount, date')
          .eq('family_id', familyId).gte('date', thisMonth.from).lte('date', thisMonth.to);
        if (after) query = query.gt('id', after);
        return query.order('id').limit(limit);
      }, { max: MONTH_TXN_MAX })
      : Promise.resolve({ data: [] as HomeTxn[], error: null }),
    supabase.from('family_photos').select('id, url, thumbnail_url, caption, taken_at, created_at')
      .eq('family_id', familyId).order('created_at', { ascending: false }).limit(4),
    supabase.from('family_messages').select('id, sender_id, sender_name, sender_avatar, content, created_at, read_by')
      .eq('family_id', familyId).is('deleted_at', null).order('created_at', { ascending: false }).limit(4),
    supabase.from('chore_assignments').select('id', { count: 'exact', head: true })
      .eq('family_id', familyId).gte('due_at', todayStart.toISOString()).lt('due_at', todayEnd.toISOString()),
    supabase.from('chore_assignments').select('id', { count: 'exact', head: true })
      .eq('family_id', familyId).eq('status', 'approved').gte('due_at', todayStart.toISOString()).lt('due_at', todayEnd.toISOString()),
    supabase.from('todo_items').select('id', { count: 'exact', head: true })
      .eq('family_id', familyId).eq('is_done', false).lt('due_date', todayIso),
    supabase.from('family_reminders').select('id', { count: 'exact', head: true })
      .eq('family_id', familyId).eq('status', 'active').not('remind_at', 'is', null).lt('remind_at', now.toISOString()),
    // Only lists the family has not archived (readOnOpenGroceryLists).
    readOnOpenGroceryLists(supabase, familyId, (lists) => supabase.from('grocery_items').select('id', { count: 'exact', head: true })
      .eq('family_id', familyId).in('list_id', lists).eq('is_checked', false)),
  ]);

  const memberList = (members ?? []) as Member[];
  const memberById = new Map(memberList.map((m) => [m.id, m]));
  const birthdaysSoon = countMatchingResult({ data: memberList, count: memberCount, error: membersError }, (member) => {
    if (!member.birthday) return false;
    // Counted from the family's day (`todayKey`), not the host's.
    const days = birthdayCountdown(member.birthday, todayKey)?.days;
    return days !== undefined && days >= 0 && days <= 14;
  });
  const outcomeSnapshot = {
    eventsToday: countFromResult({ count: todayEventsCount, error: todayEventsError }),
    overdueTasks: countFromResult({ count: tasksOverdue, error: tasksOverdueError }),
    openGrocery: countFromResult({ count: openGrocery, error: groceryError }),
    birthdaysSoon,
  };
  if (Object.values(outcomeSnapshot).some((count) => count === null)) {
    console.error('[home] outcome discovery read failed or incomplete', { membersError, todayEventsError, tasksOverdueError, groceryError });
  }

  // M8 — the composed schedule model for today's events (leave-by, driver, car,
  // dinner and care constraints), so the Today strip says WHY an event needs
  // attention instead of the bare "Today". Started here, awaited before
  // `buildToday`, so it overlaps the reads below. The loader is fail-closed:
  // a failed read is logged there and shown as a retryable note under the
  // strip, never as a strip that looks all clear.
  const schedulePromise = loadScheduleIntelligence(supabase, { familyId, tz, now, fromMs: dayBounds.start, toMs: dayBounds.end });
  const me = ctx.active.member;
  // Empty when there is no name: roleGreeting then uses the catalogue's own
  // word for "there", which an English literal here overrode in every language.
  const myFirstName = (me.display_name?.trim() || ctx.user.email?.split('@')[0] || '').split(' ')[0];

  // A score built on a count that never came back is a guess: a failed read
  // answered 0, and 0 overdue is exactly what scores 100 / A, "Great job!".
  const overdueRemindersCount = countFromResult({ count: overdueReminders, error: overdueRemindersError });
  const scoreUnavailable = overdueRemindersCount === null || outcomeSnapshot.overdueTasks === null
    || countFromResult({ count: choresToday, error: choresTodayError }) === null
    || countFromResult({ count: choresDone, error: choresDoneError }) === null;
  if (scoreUnavailable) console.error('[home] family score inputs failed', { choresTodayError, choresDoneError, tasksOverdueError, overdueRemindersError });
  const score = familyScore({
    choresToday: choresToday ?? 0,
    choresDone: choresDone ?? 0,
    tasksOverdue: tasksOverdue ?? 0,
    overdueReminders: overdueReminders ?? 0,
  });

  if (txnsError) console.error('[home] month finances read failed', txnsError);
  // The family's month, as the read above is: summarizeMonthFinances keeps the
  // rows of the UTC month of the date it is given, and `now` is Greenwich's,
  // which on a month's last evening in Los Angeles is already next month.
  const finances = summarizeMonthFinances((txns ?? []) as HomeTxn[], new Date(`${todayKey}T12:00:00Z`));

  // Two id-list lookups that both depend only on the batch above and on nothing
  // from each other, so they go out together rather than one after the other.
  // Each keeps its own "no ids, no query" short-circuit. Audit C4-S4-07.
  const plans = (dinnerPlans ?? []) as { plan_date: string; meal_id: string | null }[];
  const mealIds = [...new Set(plans.map((p) => p.meal_id).filter((x): x is string => !!x))];
  const choreList = (choreRows ?? []) as { id: string; status: string; member_id: string; chore_id: string }[];
  const choreIds = [...new Set(choreList.map((c) => c.chore_id))];
  const [{ data: meals }, { data: choreDefs }] = await Promise.all([
    mealIds.length
      ? supabase.from('meals').select('id, name, notes, recipe_url').in('id', mealIds)
      : Promise.resolve({ data: [] as { id: string; name: string; notes: string | null; recipe_url: string | null }[] }),
    choreIds.length
      ? supabase.from('chores').select('id, title').in('id', choreIds).eq('family_id', familyId)
      : Promise.resolve({ data: [] as { id: string; title: string }[] }),
  ]);

  // This week's dinner meals → today's pick + which days are planned.
  const mealById = new Map((meals ?? []).map((m) => [m.id, m]));
  const plannedDates = new Set(plans.filter((p) => p.meal_id).map((p) => p.plan_date));
  const todayPlan = plans.find((p) => p.plan_date === todayIso);
  const todayMeal = todayPlan?.meal_id ? mealById.get(todayPlan.meal_id) : undefined;

  // Chore titles for the listed assignments.
  const choreTitleById = new Map((choreDefs ?? []).map((c) => [c.id, c.title]));

  const msgs = (messages ?? []) as { id: string; sender_id: string | null; sender_name: string | null; sender_avatar: string | null; content: string | null; created_at: string; read_by: string[] }[];

  // §16 Command Center reads. The family's own day (not the server's): the
  // window and the day key come from the family timezone so "today" is today
  // for them. Every read is family-scoped and captures its error; a failed
  // read logs and renders as empty rather than as a false "all clear" — except
  // the approvals inbox, whose failure is shown, because "nothing needs you"
  // is a claim.
  const dayEndIso = todayEnd.toISOString();
  const manager = isManager(me.role);
  // These two are ServiceResults, not Postgrest responses, so they stay OUTSIDE
  // settleAll — it substitutes the { data, error } shape for a rejection, which
  // has no `ok` to branch on. That reasoning is right and unchanged. What it
  // never justified was awaiting them BEFORE the batch: they depend on nothing
  // in it, so three sequential waits were three round trips where one would do.
  // Promise.all keeps every shape and every fallback intact. Audit C4-S4-07.
  const [aiApprovalsRes, completedRes, [
    activeRunsRes, recsRes,
    moneyApprovalsRes, choreSignoffRes, todosDueRes, choresDueRes, remindersDueRes,
  ]] = await Promise.all([
    listPending(scopeFromUserContext(ctx, supabase)).catch((cause) => {
      console.warn('[home] pending AI approvals read threw', cause);
      return { ok: false as const, error: String(cause) };
    }),
    loadCompletedByBubaly(supabase, familyId, { now, limit: 6, viewer: { role: ctx.active.role, memberId: ctx.active.member.id } }).catch((cause) => {
      console.error('[home] completed-by-Bubaly read threw', cause);
      return { ok: false as const, error: String(cause) };
    }),
    settleAll([
    supabase.from('family_automation_runs').select('id, summary, state, plan_id, updated_at, created_at')
      .eq('family_id', familyId).in('state', [...WORKING_RUN_STATES]).order('updated_at', { ascending: false }).limit(8),
    supabase.from('family_ai_recommendations').select('id, title, body, priority, cta_href, created_at')
      .eq('family_id', familyId).eq('status', 'pending').order('created_at', { ascending: false }).limit(5),
    manager
      ? supabase.from('parent_approvals').select('id, kind, amount_cents, created_at')
          .eq('family_id', familyId).eq('status', 'pending').order('created_at', { ascending: false }).limit(20)
      : Promise.resolve({ data: [] as ParentApprovalRow[], error: null }),
    manager
      ? supabase.from('chore_assignments').select('id', { count: 'exact', head: true }).eq('family_id', familyId).eq('status', 'submitted')
      : Promise.resolve({ count: 0, error: null }),
    supabase.from('todo_items').select('id, title, due_date, priority, assigned_to_id')
      .eq('family_id', familyId).eq('is_done', false).lte('due_date', todayKey).order('due_date', { ascending: true }).limit(20),
    supabase.from('chore_assignments').select('id, chore_id, member_id, status, due_at')
      .eq('family_id', familyId).in('status', ['todo', 'in_progress']).lt('due_at', dayEndIso).order('due_at', { ascending: true }).limit(20),
    // A reminder an Autopilot card made is listed only to the card's readers
    // (lib/autopilot/reminder-cards.ts), as the dashboard lists it: an accepted
    // insurance card's unassigned "Renew dental insurance (Smile Co)" is the
    // managers' and the member the policy names, a renewal's is not a guest's.
    // Every other reminder is on Today as before, whoever it is for.
    readVisibleReminders((from, to) => supabase.from('family_reminders').select('id, title, remind_at, member_id, priority, idempotency_key, tags')
      .eq('family_id', familyId).eq('status', 'active').not('remind_at', 'is', null).lte('remind_at', dayEndIso)
      .order('remind_at', { ascending: true }).order('id').range(from, to),
    { limit: 20, viewer: { role: ctx.active.role, memberId: me.id }, cards: reminderCardsReader(supabase, familyId, {
      keyOf: (cardId) => suggestionReminderKey(familyId, cardId),
      sourceTagOf: suggestionSourceTag,
      onError: (error) => console.error('[home] autopilot reminder cards read failed', error),
    }) }),
    ]),
  ]);
  for (const [label, res] of [
    ['active runs', activeRunsRes],
    ['recommendations', recsRes], ['money approvals', moneyApprovalsRes], ['chore sign-offs', choreSignoffRes],
    ['todos due', todosDueRes], ['chores due', choresDueRes], ['reminders due', remindersDueRes],
  ] as const) {
    if (res.error) console.error(`[home] ${label} read failed`, res.error);
  }
  if (!aiApprovalsRes.ok) console.error('[home] pending AI approvals read failed', aiApprovalsRes.error);

  const activeRuns = (activeRunsRes.data ?? []) as WorkingRunRow[];
  const activePlanIds = activeRuns.map((r) => r.plan_id).filter((x): x is string => !!x);
  // Both of these depend on the batch above and on nothing from each other —
  // the plan steps for the working-run strip, and the chore titles the batch's
  // own rows referenced but the earlier lookup did not cover. One wait, not
  // two. Audit C4-S4-07.
  const choresDue = (choresDueRes.data ?? []) as TodayChoreRow[];
  const missingChoreIds = [...new Set(choresDue.map((c) => c.chore_id).filter((id) => !choreTitleById.has(id)))];
  const [
    { data: activeStepRows, error: activeStepError },
    { data: moreChores, error: moreChoresError },
  ] = await Promise.all([
    activePlanIds.length
      ? supabase.from('ai_plan_steps').select('plan_id, status').eq('family_id', familyId).in('plan_id', activePlanIds)
      : Promise.resolve({ data: [] as WorkingStepRow[], error: null }),
    missingChoreIds.length
      ? supabase.from('chores').select('id, title').in('id', missingChoreIds).eq('family_id', familyId)
      : Promise.resolve({ data: [] as { id: string; title: string }[], error: null }),
  ]);
  if (activeStepError) console.error('[home] active run steps read failed', activeStepError);
  if (moreChoresError) console.error('[home] chore titles read failed', moreChoresError);
  for (const c of moreChores ?? []) choreTitleById.set(c.id, c.title);
  const workingRuns = workingRunsFrom(activeRuns, (activeStepRows ?? []) as WorkingStepRow[]);

  const completedItems = completedRes.ok ? completedRes.data : [];
  const completedError = completedRes.ok ? null : completedRes.error;

  const aiApprovals = aiApprovalsRes.ok ? aiApprovalsRes.data : [];
  const recommendations = (recsRes.data ?? []) as (RecommendationRow & { body: string | null })[];
  const homeNeeds = buildHomeNeeds({
    approvals: (moneyApprovalsRes.data ?? []) as ParentApprovalRow[],
    renewals: [], documents: [], conflicts: [],
    pendingApprovals: choreSignoffRes.count ?? 0,
    overdueMeds: false,
    overdueReminders: overdueReminders ?? 0,
    dueTodayReminders: 0,
    pendingChores: 0, lowGrocery: false, openTodos: 0,
    now,
    // A money approval's amount and the words around it, in this reader's locale.
    reader: { locale: locale.code, t: tr },
    aiApprovals: aiApprovals.map((a) => ({ id: a.id, title: a.title, runId: a.runId, priority: a.priority ?? null, requestedAt: a.requestedAt, expiresAt: a.expiresAt })),
    awaitingRuns: activeRuns as AwaitingRunRow[],
    recommendations,
  });
  const needs = topNeeds(homeNeeds, 5);
  const needsHeader = needsHeadline(summarizeNeeds(homeNeeds));
  // "Nothing needs you" is a claim about every source above; one that did not
  // answer makes it unknowable, and a pending purchase request or AI approval
  // would be reported as not existing.
  const needsUnavailable = !aiApprovalsRes.ok || overdueRemindersCount === null
    || [activeRunsRes, recsRes, moneyApprovalsRes, choreSignoffRes].some((res) => res.error);

  const scheduleRes = await schedulePromise;
  let todayCalendarUnavailable=!!todayEventsError;
  let upcomingCalendarUnavailable=!!upcomingEventsError;
  let visibleToday: CalendarDisplayOccurrence[]=[];
  let visibleUpcoming: ReturnType<typeof projectCalendarWindow<CalendarDisplayOccurrence>>=[];
  try { visibleToday=projectCalendarDay(todayEvents??[],todayKey,tz); }
  catch { todayCalendarUnavailable=true; }
  try { visibleUpcoming=projectCalendarWindow(upcomingEvents??[],dayKeyInTz(todayEnd,tz),dayKeyInTz(new Date(Date.now()+31*86400000),tz),tz); }
  catch { upcomingCalendarUnavailable=true; }
  // "A clear day" says nothing is due as well as nothing scheduled.
  const todayDueUnavailable = !!(todosDueRes.error || choresDueRes.error || remindersDueRes.error);
  const today = buildToday({
    events: (visibleToday.slice(0,8) as TodayEventRow[]),
    todos: (todosDueRes.data ?? []) as TodayTodoRow[],
    chores: choresDue,
    reminders: (remindersDueRes.data ?? []) as TodayReminderRow[],
    choreTitles: Object.fromEntries(choreTitleById),
    todayKey, tz, now,
    ...(scheduleRes.ok ? { insights: scheduleRes.data.byEvent } : {}),
  });

  // R11 — the category metric: how much family admin the system removed this
  // week — beside the activation-milestone read below. Three independent reads
  // that were three sequential waits. Audit C4-S4-07.
  const [timeSaved, valueComparison, activationRead] = await Promise.all([
    loadTimeSaved(supabase, familyId, now),
    loadFamilyValue(supabase, familyId, now),
    supabase.from('activation_events').select('id')
      .eq('family_id', familyId).eq('user_id', ctx.user.id)
      .eq('milestone', FIRST_VALUE_MILESTONE).limit(1),
  ]);

  // Setup nudge — the ONLY route into /dashboard/setup (the re-onboarding
  // surface was otherwise unreachable). Managers only, and gated cheaply: one
  // indexed read of the lifecycle row skips everything for completed accounts;
  // the full completeness resolve runs only for the needs-setup / reset cohort.
  // Degrades to "no nudge" pre-migration.
  // M30 — "Do one thing now". Only for someone who has not reached first value
  // yet. The milestone is read PER PERSON, not per family, which is both what
  // `activation_events` RLS allows (a row is readable only by the user who
  // recorded it) and the right reading: a second parent joining a settled
  // household is still on their own first session. The outcome snapshot is
  // already loaded for the discovery cards above. A failed
  // read hides the card and logs — the card is an offer, so withholding it says
  // nothing false, while showing it on a guess would claim they are new.
  let firstThing: FirstThing | null = null;
  const { data: activated, error: activationError } = activationRead;
  if (activationError) console.error('[home] activation milestone read failed', activationError);
  else if ((activated ?? []).length === 0 && Object.values(outcomeSnapshot).every((count) => count !== null)) {
    firstThing = pickFirstThing({
      eventsToday: outcomeSnapshot.eventsToday!,
      overdueTasks: tasksOverdue ?? 0,
      openGrocery: openGrocery ?? 0,
      birthdaysSoon: birthdaysSoon!,
    });
  }

  let setupNudge: { score: number; headline: string } | null = null;
  if (isManager(me.role)) {
    try {
      const adminClient = createServiceClient();
      const progress = await getOnboardingProgress(adminClient, ctx.user.id);
      if (progress?.status !== 'completed') {
        const { result } = await resolveCompleteness(adminClient, ctx.user.id, familyId);
        if (!result.isComplete) setupNudge = { score: result.score, headline: result.headline };
      }
    } catch { /* onboarding_progress not migrated yet → no nudge */ }
  }

  // M39 — the referral prompt. Shown to managers once the family has invited
  // at least one member (counted server-side from `invites`), until this user
  // dismisses it (persisted on their own preferences row). Every read captures
  // its error: a failed read logs and shows NO card — a promo must never be
  // rendered on a guess, and its absence is not a claim about anything.
  let referralCard: { give: string; get: string } | null = null;
  if (manager) {
    try {
      const [invitesRes, prefsRes, referralConfig] = await Promise.all([
        settle(supabase.from('invites').select('id', { count: 'exact', head: true }).eq('family_id', familyId)),
        settle(supabase.from('user_preferences').select('notification_prefs').eq('user_id', ctx.user.id).maybeSingle()),
        getReferralConfigResult(createServiceClient()),
      ]);
      if (invitesRes.error || prefsRes.error || referralConfig.error) {
        console.error('[home] referral card read failed', invitesRes.error ?? prefsRes.error ?? referralConfig.error);
      } else {
        const prefs = (prefsRes.data?.notification_prefs as Record<string, unknown> | null) ?? {};
        const dismissed = typeof prefs[REFERRAL_HOME_CARD_DISMISSED_KEY] === 'string';
        const { config } = referralConfig;
        if ((invitesRes.count ?? 0) >= 1 && !dismissed && config.enabled) {
          referralCard = { give: fmtMoney(config.referredRewardCents), get: fmtMoney(config.referrerRewardCents) };
        }
      }
    } catch (err) {
      // A promo may never take Home down with it (e.g. no service-role key in
      // a preview env): log, show no card, and leave the rest of Home intact.
      console.error('[home] referral card read failed', err);
    }
  }

  return (
    <div className="space-y-6 pb-28">
      {/* Header: greeting + quick actions */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <h1 className="text-2xl font-black sm:text-3xl">
            {roleGreeting(me.role, myFirstName, dayPhase(now, tz), tr)}
            {roleSurface(me.role).tone !== 'kid' && <span aria-hidden> 👋</span>}
          </h1>
          <p className="mt-1 text-sm text-muted">{tr('home.hereAposSWhatAposS')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {ACTIONS.map((a) => (
            <Link key={a.label} href={a.href}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-sm font-semibold transition',
                a.primary ? 'bg-brand text-white hover:brightness-95' : 'border border-border bg-surface/40 hover:bg-elevated',
              )}>
              <a.icon className="h-4 w-4" /> {a.label}
            </Link>
          ))}
        </div>
      </div>

      {/* M30 — one real next step for a family that has not reached first value. */}
      {/* Each widget below reads its own data and is additive to the page. A
          boundary between them is what stops the fourteenth, meeting an
          unexpected shape, from taking the other thirteen to error.tsx —
          the failure mode the kiosk already fixed for itself. */}
      {ctx.active.role !== 'guest' && (
        <WidgetBoundary label="link-accounts"><LinkAccountsPrompt userId={ctx.user.id} familyId={familyId} email={ctx.user.email} /></WidgetBoundary>
      )}
      {firstThing && <DoOneThingCard thing={firstThing} />}
      <WidgetBoundary label="outcomes"><OutcomesStrip href="/home" snapshot={outcomeSnapshot} /></WidgetBoundary>

      {/* Finish-setup nudge → /dashboard/setup (needs-setup / reset cohort). */}
      {setupNudge && (
        <Link
          href="/dashboard/setup"
          className="flex items-center gap-3 rounded-2xl border border-brand/30 bg-brand/5 px-4 py-3 transition hover:border-brand/50 hover:bg-brand/10"
        >
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-brand/15 text-brand-text">
            <Rocket className="h-5 w-5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-semibold">{setupNudge.headline}</span>
            <span className="block text-xs text-muted">{tr('home.aCoupleOfQuickQuestionsTailor')}</span>
          </span>
          <span className="hidden shrink-0 items-center gap-2 sm:flex">
            <span className="rounded-full bg-brand/15 px-2.5 py-1 text-xs font-bold text-brand-text tabular-nums">{setupNudge.score}{tr('home.setUp')}</span>
            <ArrowRight className="h-4 w-4 text-muted" />
          </span>
        </Link>
      )}

      {/* M39 — refer a family, once the household itself is invited. */}
      {referralCard && <ReferralHomeCard give={referralCard.give} get={referralCard.get} />}

      {/* R6 — intent-based entry, made primary: one NL bar routes to the reasoning
          engine ("plan Emma's party"), a page, or the assistant. */}
      <WidgetBoundary label="ask-bar"><AskBar /></WidgetBoundary>

      {/* §16 Command Center: what needs a person, what Bubaly is doing, the
          family's day, what is coming, and what Bubaly finished. Home shows the
          top five; the full, uncapped queue (M5) lives at /dashboard/needs-you. */}
      <NeedsAttention
        items={needs.shown}
        more={needs.more}
        headline={needsHeader}
        approvals={Object.fromEntries(aiApprovals.map((a) => [a.id, a]))}
        moneyApprovalKinds={Object.fromEntries(((moneyApprovalsRes.data ?? []) as ParentApprovalRow[]).map((a) => [a.id, a.kind]))}
        // A recommendation's body is the planner's reasoning, which can touch
        // money or documents: the managers' to read, as they decide it.
        recommendationBodies={manager ? Object.fromEntries(recommendations.map((r) => [r.id, r.body])) : {}}
        canDecide={manager}
        seeAllHref="/dashboard/needs-you"
        unavailable={needsUnavailable}
        retryHref="/home"
      />

      <WidgetBoundary label="working-on"><WorkingOn familyId={familyId} initial={workingRuns} historyHref="/dashboard/concierge/runs" /></WidgetBoundary>

      <Card>
        <CardHead icon={Clock} title={tr('home.today')} href="/dashboard/calendar" action="View calendar" />
        {todayCalendarUnavailable && <p role="alert">{tr('home.couldNotCheckTodaysSchedule')} <Link href="/home">{tr('home.tryAgain')}</Link></p>}
        {todayDueUnavailable && <p role="alert">{tr('home.couldNotCheckWhatIsDueToday')} <Link href="/home">{tr('home.tryAgain')}</Link></p>}
        {!todayCalendarUnavailable && !todayDueUnavailable && today.schedule.length === 0 && today.tasks.length === 0 && <EmptyRow>{tr('home.aClearDayNothingScheduledAnd')}</EmptyRow>}
        {today.schedule.length > 0 && (
          <ul className="space-y-3" aria-label={i18nT('home.todaysSchedule')}>
            {today.schedule.map((item) => {
              const who = item.memberId ? memberById.get(item.memberId) : undefined;
              return (
                <li key={item.key}>
                  <Link href={item.href} className="flex min-h-[44px] gap-3 rounded-xl focus-ring">
                    <div className="w-16 shrink-0 text-xs font-semibold text-brand-text">{item.allDay ? 'All day' : fmtTime(item.at)}</div>
                    <div className="min-w-0 flex-1 border-l border-border pl-3">
                      <p className="truncate text-sm font-semibold">{item.title}</p>
                      <p className="truncate text-xs text-muted">{item.kind === 'reminder' ? 'Reminder' : 'Event'}{who ? ` · ${firstName(who.display_name)}` : ''}</p>
                      {item.insight && (
                        <p className={cn('truncate text-xs font-semibold', item.insight.severity === 'urgent' ? 'text-rose-400' : item.insight.severity === 'warn' ? 'text-amber-500' : 'text-muted')}>
                          {i18nT(item.insight.reasonKey, item.insight.params)}
                        </p>
                      )}
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
        {!scheduleRes.ok && (
          <p role="alert" className="mt-3 text-xs text-rose-400">
            {tr('home.couldNotCheckTodaysSchedule')}{' '}
            <Link href="/home" className="font-semibold underline underline-offset-2">{tr('home.tryAgain')}</Link>
          </p>
        )}
        {today.tasks.length > 0 && (
          <ul className={cn('space-y-2.5', today.schedule.length > 0 && 'mt-4 border-t border-border pt-4')} aria-label={tr('home.dueToday')}>
            {today.tasks.map((item) => {
              const who = item.memberId ? memberById.get(item.memberId) : undefined;
              const overdue = item.bucket === 'overdue';
              return (
                <li key={item.key}>
                  <Link href={item.href} className="flex min-h-[44px] items-center gap-3 rounded-xl focus-ring">
                    <span className={cn('h-4 w-4 shrink-0 rounded-full border-2', overdue ? 'border-rose-400/70' : 'border-emerald-400/60')} aria-hidden />
                    <p className="min-w-0 flex-1 truncate text-sm">{item.title}</p>
                    <span className={cn('shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-semibold', overdue ? 'bg-rose-500/15 text-rose-400' : 'bg-amber-500/15 text-amber-400')}>{item.reason}</span>
                    {who && <Avatar name={who.display_name} color={who.color ?? undefined} size={22} className="shrink-0 rounded-full" />}
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <Card>
        <CardHead icon={CalendarDays} title={tr('home.comingUp')} href="/dashboard/calendar" action="View calendar" />
        <div className="space-y-2.5">
          {upcomingCalendarUnavailable && <p role="alert">{tr('home.couldNotCheckTodaysSchedule')} <Link href="/home">{tr('home.tryAgain')}</Link></p>}
          {!upcomingCalendarUnavailable && visibleUpcoming.length === 0 && <EmptyRow>{tr('home.nothingOnTheHorizonYet')}</EmptyRow>}
          {(!upcomingCalendarUnavailable?visibleUpcoming.slice(0,5):[]).map((e) => {
            const owner = e.assignee_id ? memberById.get(e.assignee_id) : undefined;
            return (
              <Link key={calendarConsumerKey(e)} href="/dashboard/calendar" className="flex min-h-[44px] items-center gap-3 rounded-xl focus-ring">
                <div className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-elevated text-center">
                  {/* The badge's month and day are the FAMILY's (`fmtDate` is bound to
                      `tz`), not the host's: `d.getDate()` on a UTC host put a 7pm
                      Californian event on tomorrow's square. */}
                  <span className="text-[9px] font-bold uppercase text-muted leading-none">{fmtDate(e.all_day ? e.displayDay : e.displayStartsAt, 'MMM')}</span>
                  <span className="text-sm font-black leading-none">{fmtDate(e.all_day ? e.displayDay : e.displayStartsAt, 'd')}</span>
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold">{e.title}</p>
                  <p className="truncate text-xs text-muted">{e.all_day ? 'All day' : fmtTime(e.displayStartsAt)}</p>
                </div>
                {owner && <Avatar name={owner.display_name} color={owner.color ?? undefined} size={24} className="shrink-0 rounded-full" />}
              </Link>
            );
          })}
        </div>
      </Card>

      <WidgetBoundary label="completed"><CompletedByBubaly items={completedItems} error={completedError} historyHref="/dashboard/concierge/runs?state=done" retryHref="/home" /></WidgetBoundary>

      {/* R11 — the category metric: "N hours saved this week" */}
      <WidgetBoundary label="time-saved"><TimeSavedBanner result={timeSaved} retryHref="/home" /></WidgetBoundary>
      <WidgetBoundary label="value-comparison"><FamilyValueComparison initial={{ familyId, result: valueComparison }} /></WidgetBoundary>

      {/* Time-of-day "Focus now" strip — surfaces what matters at this hour
          (morning: schedule/weather/school · night: tomorrow/prep/reflect). */}
      <WidgetBoundary label="time-of-day"><TimeOfDayFocus role={me.role} timezone={tz} /></WidgetBoundary>

      {/* Anticipatory "Get ready" banner — the next imminent moment's prep, or
          nothing when the horizon is clear. See /dashboard/moments. */}
      <WidgetBoundary label="moment"><HomeMomentCard /></WidgetBoundary>

      {/* Delight: today's memories from past years, or nothing on an ordinary day. */}
      <WidgetBoundary label="on-this-day"><OnThisDayCard /></WidgetBoundary>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        {/* My Family */}
        <Card className="lg:col-span-2">
          <CardHead icon={Sparkles} title={tr('home.myFamily')} href="/dashboard/family-tree" />
          <div className="flex flex-wrap gap-5">
            {memberList.map((m) => (
              <div key={m.id} className="flex w-16 flex-col items-center gap-1.5 text-center">
                <Avatar name={m.display_name} color={m.color ?? undefined} size={52} className="rounded-full" />
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold">{firstName(m.display_name)}</p>
                  <p className="truncate text-[10px] text-muted">{memberTagline(m, ctx.user.id, todayKey)}</p>
                </div>
              </div>
            ))}
            <Link href="/dashboard/settings#members" className="flex w-16 flex-col items-center gap-1.5 text-center text-muted hover:text-brand-text">
              <span className="grid h-[52px] w-[52px] place-items-center rounded-full border border-dashed border-border"><Plus className="h-5 w-5" /></span>
              <span className="text-[10px]">{tr('home.invite')}</span>
            </Link>
          </div>
        </Card>

        {/* Family Score */}
        <Card>
          <CardHead icon={Sparkles} title={tr('home.familyScore')} href="/dashboard/readiness" action="View insights" />
          {scoreUnavailable ? (
            <p role="alert" className="text-sm text-muted">{tr('home.familyScoreUnavailable')} <Link href="/home" className="font-semibold underline underline-offset-2">{tr('home.tryAgain')}</Link></p>
          ) : (
          <div className="flex flex-1 items-center gap-4">
            <Ring value={score.score}>
              <div>
                <p className="text-2xl font-black leading-none">{score.score}</p>
                <p className="text-[10px] text-muted">{score.grade}</p>
              </div>
            </Ring>
            <p className="text-sm text-muted">{score.message}</p>
          </div>
          )}
        </Card>

        {/* Tasks */}
        <Card>
          <CardHead icon={ListChecks} title={tr('home.tasks')} href="/dashboard/todos" />
          <div className="space-y-2.5">
            {tasksError && <p role="alert" className="text-sm text-muted">{tr('home.couldNotLoadOpenTasks')} <Link href="/home" className="font-semibold underline underline-offset-2">{tr('home.tryAgain')}</Link></p>}
            {!tasksError && (tasks ?? []).length === 0 && <EmptyRow>{tr('home.noOpenTasksNicelyDone')}</EmptyRow>}
            {((tasks ?? []) as { id: string; title: string; due_date: string | null; assigned_to_id: string | null }[]).map((t) => {
              const owner = t.assigned_to_id ? memberById.get(t.assigned_to_id) : undefined;
              // The amber "due today" treatment reads the date, not the word.
              // Branching on `due === 'Today'` made the highlight a hostage of
              // the copy: translate the label and the badge silently goes grey.
              const dueToday = t.due_date != null && t.due_date === todayIso;
              // `due_date` is a DATE: `fmtDate` renders a day key in no zone at all.
              const due = t.due_date ? (dueToday ? 'Today' : fmtDate(t.due_date, 'MMM d')) : null;
              return (
                <div key={t.id} className="flex items-center gap-3">
                  <span className="h-4 w-4 shrink-0 rounded-full border-2 border-emerald-400/60" />
                  <p className="min-w-0 flex-1 truncate text-sm">{t.title}</p>
                  {due && <span className={cn('shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-semibold', dueToday ? 'bg-amber-500/15 text-amber-400' : 'text-muted')}>{due}</span>}
                  {owner && <Avatar name={owner.display_name} color={owner.color ?? undefined} size={22} className="shrink-0 rounded-full" />}
                </div>
              );
            })}
          </div>
          <Link href="/dashboard/todos" className="mt-3 flex items-center justify-center gap-1.5 rounded-xl border border-dashed border-border py-2 text-xs font-semibold text-muted transition hover:text-brand-text">
            <Plus className="h-3.5 w-3.5" /> {tr('home.addANewTask')}
          </Link>
        </Card>

        {/* What's for Dinner */}
        <Card>
          <CardHead icon={ChefHat} title={i18nT('home.whatsForDinner')} href="/dashboard/meals" action="View meal plan" />
          <div className="flex-1">
            {todayMeal ? (
              <div>
                <p className="text-base font-bold">{todayMeal.name}</p>
                {todayMeal.notes && <p className="mt-0.5 text-xs text-muted line-clamp-2">{todayMeal.notes}</p>}
              </div>
            ) : (
              <EmptyRow>{tr('home.noDinnerPlannedForToday')}</EmptyRow>
            )}
            <div className="mt-4 flex justify-between gap-1">
              {week.map((d) => (
                <div key={d.date} className={cn(
                  'flex h-12 w-10 flex-col items-center justify-center rounded-xl text-center',
                  d.isToday ? 'bg-brand text-white' : plannedDates.has(d.date) ? 'bg-emerald-500/15 text-emerald-400' : 'bg-elevated text-muted',
                )}>
                  <span className="text-[9px] font-bold uppercase leading-none">{d.dow}</span>
                  <span className="text-sm font-black leading-none">{d.dom}</span>
                </div>
              ))}
            </div>
          </div>
        </Card>

        {/* Chores */}
        <Card>
          <CardHead icon={ClipboardCheck} title={tr('home.chores')} href="/dashboard/chores" />
          <div className="space-y-2.5">
            {choreRowsError && <p role="alert" className="text-sm text-muted">{tr('home.couldNotLoadChores')} <Link href="/home" className="font-semibold underline underline-offset-2">{tr('home.tryAgain')}</Link></p>}
            {!choreRowsError && (choreRows ?? []).length === 0 && <EmptyRow>{tr('home.noChoresAssigned')}</EmptyRow>}
            {choreList.map((c) => {
              const owner = memberById.get(c.member_id);
              const done = c.status === 'approved';
              return (
                <div key={c.id} className="flex items-center gap-3">
                  <span className={cn('grid h-4 w-4 shrink-0 place-items-center rounded-full border-2', done ? 'border-emerald-400 bg-emerald-400/20 text-emerald-400' : 'border-muted/50')}>
                    {done && <Check className="h-2.5 w-2.5" />}
                  </span>
                  <p className={cn('min-w-0 flex-1 truncate text-sm', done && 'text-muted line-through')}>{choreTitleById.get(c.chore_id) ?? 'Chore'}</p>
                  {owner && <span className="shrink-0 text-xs text-muted">{firstName(owner.display_name)}</span>}
                </div>
              );
            })}
          </div>
          <Link href="/dashboard/chores" className="mt-3 flex items-center justify-center gap-1.5 rounded-xl border border-dashed border-border py-2 text-xs font-semibold text-muted transition hover:text-brand-text">
            <Plus className="h-3.5 w-3.5" /> {tr('home.addAChore')}
          </Link>
        </Card>

        {/* Family Finances: a parent's or adult's (the held 0514) */}
        {manager && <Card>
          <CardHead icon={DollarSign} title={tr('home.familyFinances')} href="/dashboard/billing" action="View finances" />
          <p className="text-xs text-muted">{tr('home.thisMonth')} {monthStart.toLocaleDateString(locale.code, { month: 'long', timeZone: tz })}</p>
          {txnsError ? (
            <p role="alert" className="mt-3 text-sm text-danger">{tr('financesModule.couldNotLoadFinancialData')}</p>
          ) : (
            <div className="mt-3 flex items-center gap-4">
              <FinanceDonut income={finances.income} expenses={finances.expenses} remaining={finances.remaining} />
              <div className="flex-1 space-y-2 text-sm">
                <Row label={tr('home.totalIncome')} value={usd(finances.income)} valueClass="text-emerald-400" />
                <Row label={tr('home.totalExpenses')} value={usd(finances.expenses)} valueClass="text-rose-400" />
                <Row label={tr('home.remaining')} value={usd(finances.remaining)} valueClass="text-brand-text font-bold" />
              </div>
            </div>
          )}
        </Card>}

        {/* Recent Memories */}
        <Card className="lg:col-span-2">
          <CardHead icon={ImageIcon} title={tr('home.recentMemories')} href="/dashboard/memories" action="View all memories" />
          {(photos ?? []).length === 0 ? (
            <EmptyRow>{tr('home.noMemoriesYetCaptureYourFirst')}</EmptyRow>
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {((photos ?? []) as { id: string; url: string | null; thumbnail_url: string | null; caption: string | null; taken_at: string | null; created_at: string }[]).map((p) => {
                const src = p.thumbnail_url || p.url;
                const when = fmtDate(p.taken_at || p.created_at, 'MMM d');
                return (
                  <Link key={p.id} href="/dashboard/memories" className="group relative aspect-square overflow-hidden rounded-xl bg-elevated">
                    {/* Signed per viewer, not the stored public URL, and not through the
                        optimizer, whose output is marked public (SEC-001). */}
                    <FamilyMediaImg src={src} alt={p.caption ?? 'Family memory'} loading="lazy" decoding="async"
                      className="absolute inset-0 h-full w-full object-cover transition group-hover:scale-105"
                      fallback={<span className="grid h-full w-full place-items-center text-muted"><ImageIcon className="h-6 w-6" /></span>} />
                    <span className="absolute bottom-1 left-1 rounded bg-black/50 px-1.5 py-0.5 text-[10px] font-semibold text-white">{when}</span>
                  </Link>
                );
              })}
            </div>
          )}
        </Card>

        {/* Family Messages */}
        <Card>
          <CardHead icon={MessageCircle} title={tr('home.familyMessages')} href="/dashboard/messages" />
          <div className="space-y-3">
            {msgs.length === 0 && <EmptyRow>{tr('home.noMessagesYet')}</EmptyRow>}
            {msgs.map((m) => {
              const sender = m.sender_id ? memberById.get(m.sender_id) : undefined;
              const name = m.sender_name ?? sender?.display_name ?? 'Someone';
              const unread = !!m.sender_id && m.sender_id !== ctx.user.id && !(m.read_by ?? []).includes(ctx.user.id);
              return (
                <div key={m.id} className="flex items-start gap-3">
                  <Avatar name={name} color={sender?.color ?? undefined} src={m.sender_avatar ?? undefined} size={32} className="shrink-0 rounded-full" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="truncate text-xs font-semibold">{name.split(' ')[0]}</p>
                      <span className="shrink-0 text-[10px] text-muted">{fmtTime(m.created_at)}</span>
                    </div>
                    <p className="truncate text-xs text-muted">{m.content ?? '—'}</p>
                  </div>
                  {unread && <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-brand" />}
                </div>
              );
            })}
          </div>
        </Card>
      </div>
    </div>
  );
}

function Row({ label, value, valueClass }: { label: string; value: string; valueClass?: string }) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-muted">{label}</span>
      <span className={cn('font-semibold', valueClass)}>{value}</span>
    </div>
  );
}

export default HomeRoute;
