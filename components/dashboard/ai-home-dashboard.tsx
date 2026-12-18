import Link from 'next/link';
import {
  Sparkles, Calendar, ArrowRight, Bell, ChevronRight, Sun, Clock, MessageSquare, Plane, PhoneCall,
} from 'lucide-react';
import { createServer } from '@/lib/supabase/server';
import { settle, settleAll } from '@/lib/supabase/settle';
import type { UserContext } from '@/lib/supabase/auth';
import { isSuperAdmin } from '@/lib/supabase/auth';
import { isManager } from '@/lib/constants/roles';
import { isWithheldFromGuest } from '@/lib/auth/guest-scope';
import { suggestionVisibleTo } from '@/lib/autopilot/audience';
import { readVisibleReminders, reminderCardsReader } from '@/lib/autopilot/reminder-cards';
import { readVisiblePrefix } from '@/lib/autopilot/visible-prefix';
import { suggestionReminderKey, suggestionSourceTag } from '@/lib/services/autopilot';
import { Avatar } from '@/components/ui/avatar';
import { cn } from '@/lib/utils/cn';
import { fmtTime } from '@/lib/utils/format';
import { Rocket, Gauge, ShieldCheck } from 'lucide-react';
import { successProbability, autopilotTitleFor } from '@/lib/autopilot/engine';
import { resolveFamilyPlanLevel } from '@/lib/server/plan';
import { tierForPlanLevel, FIXED_FEATURES } from '@/lib/dashboard/registry';
import { resolvePrimary, availableFeatures, lockedFeatures } from '@/lib/dashboard/layout';
import { readDashSettings, canCustomizeDashboard, effectiveSavedKeys } from '@/lib/dashboard/permissions';
import { DashboardQuickActions } from '@/components/dashboard/quick-actions';
import { AskBubaly } from '@/components/concierge/ask-bubaly';
import { NeedsAttention } from '@/components/concierge/needs-attention';
import { WorkingOn } from '@/components/concierge/working-on';
import { CompletedByBubaly } from '@/components/concierge/completed-by-bubaly';
import { loadCompletedByBubaly } from '@/lib/home/completed';
import {
  buildToday, workingRunsFrom, WORKING_RUN_STATES,
  type TodayChoreRow, type TodayEventRow, type TodayReminderRow, type TodayTodoRow,
  type WorkingRunRow, type WorkingStepRow,
} from '@/lib/home/today';
import { listPending } from '@/lib/services/approvals';
import { addDaysToDayKey, dayKeyInTz, scopeFromUserContext, zonedDayBoundsMs } from '@/lib/services/scope';
import { Heart } from 'lucide-react';
import { loadFinishSetupNudge } from '@/lib/server/finish-setup-nudge';
import { FINISH_SETUP_HREF } from '@/lib/onboarding/flow';
import { upcomingRelationship, formatCountdown, milestoneLabel, type RelKind } from '@/lib/relationship/dates';
import { reminderAttention } from '@/lib/dashboard/reminder-attention';
import { mergeUpcoming } from '@/lib/dashboard/upcoming';
import { topNeeds, summarizeNeeds, needsHeadline } from '@/lib/home/needs-attention';
import { type ParentApprovalRow, type RenewalRow, type DocumentRow, type AwaitingRunRow, type RecommendationRow } from '@/lib/home/needs-sources';
import { daysBetweenDayKeys } from '@/lib/moments/birthdays';
import { buildHomeNeeds } from '@/lib/home/needs-build';
import { detectConflicts, type ConflictEvent } from '@/lib/home/conflicts';
import { buildHomeBrief } from '@/lib/home/home-brief';
import { briefingCalendarBounds } from '@/lib/briefing/calendar-window';
import { readDisplayCalendarOccurrences, type CalendarDisplayOccurrence } from '@/lib/calendar/display-occurrences';
import { projectCalendarDay, projectCalendarWindow } from '@/lib/calendar/consumer-spans';
import { onMembersDay } from '@/lib/calendar/members-day';
import { OPEN_HOMEWORK_STATUSES } from '@/lib/homework/board';
import type { DinnerIdea, DinnerEffort } from '@/lib/onboarding/dinner-ideas';
import { HomeOutcomeCard } from '@/components/dashboard/home-outcome-card';
import { buildInsightCandidates, rankInsights, type InsightKind, type InsightSources } from '@/lib/home/insight-of-day';
import { InsightHero } from '@/components/dashboard/insight-hero';
import { getLocaleContext } from '@/lib/i18n/server';
import { translate } from '@/lib/i18n/messages';
import type { LocaleCode } from '@/lib/i18n/locales';
import { dayPhase, phaseGreeting } from '@/lib/home/time-of-day';
import { readOnOpenGroceryLists } from '@/lib/services/groceries';
import { inAppHref } from '@/lib/auth/redirect';

function todayLabel(locale: LocaleCode) {
  return new Date().toLocaleDateString(locale, { weekday: 'long', month: 'long', day: 'numeric' });
}

export async function AiHomeDashboard({ ctx }: { ctx: UserContext }) {
  const { locale, messages } = await getLocaleContext();
  const t = (key: string, params?: Record<string, string | number>) => translate(messages, key, params);
  const familyId = ctx.active.familyId;
  const me = ctx.active.member;
  const myMemberId = me.id;
  const manager = isManager(ctx.active.role);
  // The front desk and the inbox are withheld from a guest (lib/auth/guest-scope.ts;
  // held 0509 and 0520 refuse them the rows), so their tiles are not offered.
  const offered = (href: string) => !(ctx.active.role === 'guest' && isWithheldFromGuest(href));
  const supabase = await createServer();

  const now = new Date();
  // The family's own day, not the server's (§16 Today): the window and the
  // day key resolve in the family timezone.
  const tz = ctx.active.family.timezone || 'UTC';
  const todayKey = dayKeyInTz(now, tz);
  const dayBounds = zonedDayBoundsMs(todayKey, tz);
  const todayStart = new Date(dayBounds.start);
  const todayEnd = new Date(dayBounds.end);
  const todayWindow = briefingCalendarBounds(todayKey, tz, 0, 1);
  const upcomingWindow = briefingCalendarBounds(todayKey, tz, 1, 7);
  const conflictWindow = briefingCalendarBounds(todayKey, tz, 0, 15);
  const calendarTime = new Intl.DateTimeFormat(locale.code, { timeZone: tz, hour: 'numeric', minute: '2-digit' });
  const calendarDateTime = new Intl.DateTimeFormat(locale.code, { timeZone: tz, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const calendarDate = new Intl.DateTimeFormat(locale.code, { timeZone: 'UTC', month: 'short', day: 'numeric' });
  const calendarLabel = (at: string | null, upcoming = false, allDay = false) => {
    if (!at) return '';
    const date = new Date(allDay ? `${at.slice(0, 10)}T12:00:00Z` : at);
    if (!Number.isFinite(date.getTime())) return '';
    return (allDay ? calendarDate : upcoming ? calendarDateTime : calendarTime).format(date);
  };
  const calendarNotice = (key: string) => (
    <p role="status" className="rounded-2xl border border-amber-500/30 bg-amber-500/5 px-4 py-3 text-sm text-muted">
      {t(key)}{' '}<Link href="/dashboard" className="font-semibold text-brand-text underline focus-ring">{t('root.tryAgain')}</Link>
    </p>
  );

  // Not a { data, error } read, so it sits beside the batch rather than inside
  // it. A failure costs the plan tier — defaulting to the free tier — instead
  // of rejecting every other read in the batch alongside it.
  const famPlanLevel = await resolveFamilyPlanLevel(supabase, familyId).catch((cause) => {
    console.warn('[dashboard-home] plan level read failed — assuming free', cause);
    return 0 as Awaited<ReturnType<typeof resolveFamilyPlanLevel>>;
  });

  // A reminder an Autopilot card made is listed only to the card's readers
  // (lib/autopilot/reminder-cards.ts). "Mine or nobody's" is not that rule: a
  // manager's accepted insurance card writes an unassigned reminder so the
  // managers are reminded, and read by it a guest and the child the policy does
  // not name were listed "Renew dental insurance (Smile Co)". The cards are
  // read once, only when a listed reminder could be one; if that read fails,
  // such a reminder is listed to the managers alone.
  const reminderViewer = { role: ctx.active.role, memberId: myMemberId };
  const reminderCards = reminderCardsReader(supabase, familyId, {
    keyOf: (cardId) => suggestionReminderKey(familyId, cardId),
    sourceTagOf: suggestionSourceTag,
    onError: (error) => console.error('[dashboard-home] autopilot reminder cards read failed', error),
  });

  const [
    { count: pendingChores },
    todayCalendarRes,
    { count: groceryCount, error: groceryError },
    { count: overdueMedsCount },
    { count: pendingApprovals },
    { count: openTodos },
    { data: members },
    upcomingCalendarRes,
    { data: autopilotOpen },
    { count: autopilotHandledCount },
    { count: unreadCommsCount },
    { data: activeConcierge },
    { count: unreadCallsCount },
    { data: layoutRows },
    { data: relDateRows },
    { data: dueReminderRows },
    { data: weekReminderRows },
    { data: approvalRows },
    { data: renewalRows },
    assignedCalendarRes,
    { data: documentRows },
    { data: homeworkRows },
    { count: plannedDinnerCount },
  ] = await settleAll([
    supabase.from('chore_assignments').select('id', { count: 'exact', head: true })
      .eq('family_id', familyId).eq('member_id', myMemberId).in('status', ['todo', 'in_progress']),
    readDisplayCalendarOccurrences(supabase, familyId, todayWindow, tz, { overlap: true }),
    // Only lists the family has not archived (readOnOpenGroceryLists).
    readOnOpenGroceryLists(supabase, familyId, (lists) => supabase.from('grocery_items').select('id', { count: 'exact', head: true })
      .eq('family_id', familyId).in('list_id', lists).eq('is_checked', false)),
    supabase.from('medications').select('id', { count: 'exact', head: true })
      .eq('family_id', familyId).eq('is_active', true).limit(1),
    manager
      ? supabase.from('chore_assignments').select('id', { count: 'exact', head: true })
          .eq('family_id', familyId).eq('status', 'submitted')
      : Promise.resolve({ count: 0 }),
    supabase.from('todo_items').select('id', { count: 'exact', head: true })
      .eq('family_id', familyId).eq('is_done', false),
    supabase.from('family_members').select('id, display_name, color, role')
      .eq('family_id', familyId).eq('is_active', true).order('created_at').limit(6),
    readDisplayCalendarOccurrences(supabase, familyId, upcomingWindow, tz, { overlap: true }),
    // The first twenty open cards THIS reader may see (lib/autopilot/audience.ts),
    // the rule applied before the twenty are taken (lib/autopilot/
    // visible-prefix.ts): taken first, twenty insurance cards a child is not
    // shown emptied the panel with a card of theirs behind them.
    readVisiblePrefix((from, to) => supabase.from('autopilot_suggestions')
      .select('id, title, detail, kind, urgency, confidence, payload, source_kind, member_id')
      .eq('family_id', familyId).eq('status', 'open')
      .order('urgency', { ascending: false }).order('confidence', { ascending: false }).order('id').range(from, to),
    { limit: 20, visible: (s) => suggestionVisibleTo(s, { role: ctx.active.role, memberId: myMemberId }) }),
    supabase.from('autopilot_suggestions').select('id', { count: 'exact', head: true })
      .eq('family_id', familyId).in('status', ['auto_executed', 'executed', 'approved']),
    supabase.from('family_communications').select('id', { count: 'exact', head: true })
      .eq('family_id', familyId).eq('status', 'unread'),
    supabase.from('concierge_plans').select('id, title, kind, status')
      .eq('family_id', familyId).in('status', ['planning', 'booked', 'confirmed'])
      .order('created_at', { ascending: false }).limit(2),
    supabase.from('call_logs').select('id', { count: 'exact', head: true })
      .eq('family_id', familyId).eq('is_read', false),
    supabase.from('dashboard_layouts').select('feature_keys, scope, user_id')
      .eq('family_id', familyId).is('deleted_at', null).in('scope', ['user', 'family']),
    supabase.from('relationship_dates').select('id, kind, title, event_date, recurs_annually, reminder_days_before, status')
      .eq('family_id', familyId).neq('status', 'cancelled').limit(100),
    readVisibleReminders((from, to) => supabase.from('family_reminders').select('id, title, remind_at, status, member_id, priority, idempotency_key, tags')
      .eq('family_id', familyId).eq('status', 'active').not('remind_at', 'is', null)
      .or(`member_id.eq.${myMemberId},member_id.is.null`)
      .lte('remind_at', todayEnd.toISOString()).order('remind_at', { ascending: true }).order('id').range(from, to),
    { limit: 100, viewer: reminderViewer, cards: reminderCards }),
    readVisibleReminders((from, to) => supabase.from('family_reminders').select('id, title, remind_at, idempotency_key, tags')
      .eq('family_id', familyId).eq('status', 'active').not('remind_at', 'is', null)
      .or(`member_id.eq.${myMemberId},member_id.is.null`)
      .gt('remind_at', todayEnd.toISOString())
      .lte('remind_at', new Date(Date.now() + 7 * 86400000).toISOString())
      .order('remind_at').order('id').range(from, to),
    { limit: 10, viewer: reminderViewer, cards: reminderCards }),
    // Money decisions waiting on a parent (wallet/cards/allowance) — managers only.
    manager
      ? supabase.from('parent_approvals').select('id, kind, amount_cents, created_at')
          .eq('family_id', familyId).eq('status', 'pending').order('created_at', { ascending: false }).limit(20)
      : Promise.resolve({ data: [] }),
    // Renewals approaching/expired so they surface on Home, not just in their module.
    supabase.from('renewals').select('id, title, expires_at, reminder_days, status, created_at')
      .eq('family_id', familyId).in('status', ['active', 'expired'])
      .lte('expires_at', new Date(Date.now() + 45 * 86400000).toISOString()).limit(50),
    // Assigned events through the complete local date +14 → personal double-bookings.
    readDisplayCalendarOccurrences(supabase, familyId, conflictWindow, tz, { overlap: true }),
    // Stored documents expiring within ~30 days (passports, licenses, insurance…).
    // `expires_at` is a DATE: bounded by the family's day key, not an instant.
    supabase.from('documents').select('id, title, expires_at')
      .eq('family_id', familyId).not('expires_at', 'is', null)
      .lte('expires_at', addDaysToDayKey(todayKey, 30)).limit(50),
    // T4 sources: assignments due TOMORROW that are not finished — started
    // work included, as the Homework board counts it.
    supabase.from('homework_assignments').select('title, member_id')
      .eq('family_id', familyId).in('status', OPEN_HOMEWORK_STATUSES)
      .gte('due_at', todayEnd.toISOString())
      .lt('due_at', new Date(todayEnd.getTime() + 86400000).toISOString()).limit(20),
    // T4 sources: dinners planned in the next 7 days (→ how many nights are unplanned).
    supabase.from('meal_plans').select('id', { count: 'exact', head: true })
      .eq('family_id', familyId).eq('meal_type', 'dinner')
      .gte('plan_date', todayStart.toISOString().slice(0, 10))
      .lte('plan_date', new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10)),
  ]);
  for (const [label, result] of [['today calendar', todayCalendarRes], ['upcoming calendar', upcomingCalendarRes], ['assigned calendar', assignedCalendarRes]] as const) {
    if (result.error) console.error(`[dashboard-home] ${label} read failed`, result.error);
  }
  // A grocery count that could not be read (the items, or the open-list read
  // in front of them) is unknown, not zero: nothing below may say the family
  // is all caught up or has no list on its strength.
  const groceryUnavailable = !!groceryError;
  if (groceryError) console.error('[dashboard-home] grocery read failed', groceryError);
  let todayUnavailable = !!todayCalendarRes.error;
  let upcomingUnavailable = !!upcomingCalendarRes.error;
  let conflictsUnavailable = !!assignedCalendarRes.error;
  let todayEvents: ReturnType<typeof projectCalendarDay<CalendarDisplayOccurrence>> = [];
  let upcomingEvents: ReturnType<typeof projectCalendarWindow<CalendarDisplayOccurrence>> = [];
  let conflictEventRows: ConflictEvent[] = [];
  const visibleToMember = onMembersDay(myMemberId);
  const ownedCalendar = (events: CalendarDisplayOccurrence[]) => {
    if (events.some(event => event.kind === 'native' && event.event.family_id !== familyId)) throw new Error('Calendar family changed');
    return events;
  };
  // Validate complete sets before any visibility filter or presentation cap.
  try { if (!todayUnavailable) todayEvents = projectCalendarDay(ownedCalendar(todayCalendarRes.data ?? []), todayKey, tz).filter(visibleToMember).slice(0, 5); }
  catch { todayUnavailable = true; }
  try { if (!upcomingUnavailable) upcomingEvents = projectCalendarWindow(ownedCalendar(upcomingCalendarRes.data ?? []), upcomingWindow.allDayFromDay, upcomingWindow.allDayToDay, tz).filter(visibleToMember); }
  catch { upcomingUnavailable = true; }
  try {
    if (!conflictsUnavailable) conflictEventRows = projectCalendarWindow(ownedCalendar(assignedCalendarRes.data ?? []), conflictWindow.allDayFromDay, conflictWindow.allDayToDay, tz)
      .filter(event => event.kind === 'native' && event.assignee_id !== null && (manager || event.assignee_id === myMemberId))
      .map(event => ({ ...event,
        // First visible day segments are display metadata, not the complete
        // interval used by the fifteen-day double-booking sweep.
        conflictStartsAt: new Date(Math.max(Date.parse(event.actualStartsAt), Date.parse(conflictWindow.timedFrom))).toISOString(),
        conflictEndsAt: new Date(Math.min(event.actualEndsAt === null ? Date.parse(event.actualStartsAt) + 3_600_000 : Date.parse(event.actualEndsAt), Date.parse(conflictWindow.timedTo))).toISOString(),
      }));
  } catch { conflictsUnavailable = true; }

  // §16 Command Center reads: what Bubaly is doing, what it finished, what it
  // is asking. Family-scoped; every error is captured and logged, and a failed
  // read renders as empty rather than as a false "all clear" — except the
  // approvals inbox, whose failure is logged loudly because "nothing needs
  // you" is a claim.
  // listPending returns a ServiceResult, not a Postgrest response, so it is
  // awaited beside the batch rather than inside it — settleAll's fallback is
  // the { data, error } shape and would not fit it.
  const aiApprovalsRes = await listPending(scopeFromUserContext(ctx, supabase)).catch((cause) => {
    console.warn('[dashboard-home] pending AI approvals read threw', cause);
    return { ok: false as const, error: String(cause) };
  });
  // "Completed by Bubaly" (M6): one fail-closed loader that reads the ledger for
  // the tool that acted and the plan's reason. A ServiceResult, not a Postgrest
  // response, so it is awaited BESIDE the batch — settleAll substitutes the
  // { data, error } shape for a rejection, which has no `ok` to branch on.
  const completedRes = await loadCompletedByBubaly(supabase, familyId, { now, limit: 6, viewer: { role: ctx.active.role, memberId: ctx.active.member.id } }).catch((cause) => {
    console.error('[dashboard-home] completed-by-Bubaly read threw', cause);
    return { ok: false as const, error: String(cause) };
  });
  const [activeRunsRes, recsRes, todosDueRes, choresDueRes] = await settleAll([
    supabase.from('family_automation_runs').select('id, summary, state, plan_id, updated_at, created_at')
      .eq('family_id', familyId).in('state', [...WORKING_RUN_STATES]).order('updated_at', { ascending: false }).limit(8),
    supabase.from('family_ai_recommendations').select('id, title, body, priority, cta_href, created_at')
      .eq('family_id', familyId).eq('status', 'pending').order('created_at', { ascending: false }).limit(5),
    supabase.from('todo_items').select('id, title, due_date, priority, assigned_to_id')
      .eq('family_id', familyId).eq('is_done', false).lte('due_date', todayKey).order('due_date', { ascending: true }).limit(20),
    supabase.from('chore_assignments').select('id, chore_id, member_id, status, due_at')
      .eq('family_id', familyId).in('status', ['todo', 'in_progress']).lt('due_at', todayEnd.toISOString()).order('due_at', { ascending: true }).limit(20),
  ]);
  for (const [label, res] of [
    ['active runs', activeRunsRes],
    ['recommendations', recsRes], ['todos due', todosDueRes], ['chores due', choresDueRes],
  ] as const) {
    if (res.error) console.error(`[dashboard-home] ${label} read failed`, res.error);
  }
  if (!aiApprovalsRes.ok) console.error('[dashboard-home] pending AI approvals read failed', aiApprovalsRes.error);

  const activeRuns = (activeRunsRes.data ?? []) as WorkingRunRow[];
  const activePlanIds = activeRuns.map((r) => r.plan_id).filter((x): x is string => !!x);
  const choresDue = (choresDueRes.data ?? []) as TodayChoreRow[];
  const choreIds = [...new Set(choresDue.map((c) => c.chore_id))];
  const [{ data: activeStepRows, error: activeStepError }, { data: choreDefs, error: choreDefsError }] = await settleAll([
    activePlanIds.length
      ? supabase.from('ai_plan_steps').select('plan_id, status').eq('family_id', familyId).in('plan_id', activePlanIds)
      : Promise.resolve({ data: [] as WorkingStepRow[], error: null }),
    choreIds.length
      ? supabase.from('chores').select('id, title').eq('family_id', familyId).in('id', choreIds)
      : Promise.resolve({ data: [] as { id: string; title: string }[], error: null }),
  ]);
  if (activeStepError) console.error('[dashboard-home] active run steps read failed', activeStepError);
  if (choreDefsError) console.error('[dashboard-home] chore titles read failed', choreDefsError);
  const workingRuns = workingRunsFrom(activeRuns, (activeStepRows ?? []) as WorkingStepRow[]);
  const completedItems = completedRes.ok ? completedRes.data : [];
  const completedError = completedRes.ok ? null : completedRes.error;
  const aiApprovals = aiApprovalsRes.ok ? aiApprovalsRes.data : [];
  const recommendations = (recsRes.data ?? []) as (RecommendationRow & { body: string | null })[];

  // Soonest relationship date inside its reminder window (gentle proactive
  // nudge). The family's day, not the server's: this took no anchor at all and
  // fell through to `new Date()`, so an anniversary a day out already read
  // "Today" on a UTC host from 5pm Pacific onwards.
  const relReminder = upcomingRelationship(
    ((relDateRows ?? []) as { id: string; kind: RelKind; title: string; event_date: string; recurs_annually: boolean; reminder_days_before: number; status: string }[])
      .map((d) => ({ id: d.id, kind: d.kind, title: d.title, eventDate: d.event_date, recursAnnually: d.recurs_annually, reminderDaysBefore: d.reminder_days_before, status: d.status })),
    todayKey,
  )[0];

  // A subscription suggestion's title carries money and was worded by whichever
  // scan inserted it — usually the cron, in en-US — so it is worded again here for
  // THIS reader from the facts in its payload (lib/autopilot/engine.ts).
  // Only the cards this reader may see: a subscription charge is not a
  // guest's, an insurance renewal is the managers' and its member's
  // (lib/autopilot/audience.ts). autopilot_suggestions is family-wide under
  // 0085, so the rule is applied where the cards are read, above.
  const openSuggestions = ((autopilotOpen ?? []) as { id: string; title: string; detail: string | null; kind: string; urgency: number; confidence: number; payload: unknown; source_kind: string | null; member_id: string | null }[])
    .map((s) => ({ ...s, title: autopilotTitleFor(s, locale.code, t) }));
  const concierge = (activeConcierge ?? []) as { id: string; title: string; kind: string; status: string }[];
  const autopilotProbability = successProbability(openSuggestions.map((s) => ({ urgency: s.urgency as 1 | 2 | 3, confidence: s.confidence } as never)));
  const autopilotHandled = autopilotHandledCount ?? 0;
  const topSuggestions = openSuggestions.slice(0, 3);
  const showAutopilot = openSuggestions.length > 0 || autopilotHandled > 0;

  // ── Customizable, tier-aware quick actions ──
  const { data: dashSettingsRow, error: dashSettingsError } = await supabase
    .from('family_dashboard_settings').select('allow_child_customization, lock_to_family_default').eq('family_id', familyId).maybeSingle();
  if (dashSettingsError) console.error('[dashboard-home] dashboard settings read failed', dashSettingsError);
  // A read that FAILED is not a family that never set anything — both arrive as
  // `data: null`. Normalizing that to the permissive default would render the
  // Customize control to a child whose parent turned it off. readDashSettings
  // closes that permission and reports the settings as unknown — see
  // lib/dashboard/permissions.ts for why it leaves the layout lock open.
  const { settings: dashSettings, unknown: dashSettingsUnknown } = readDashSettings(dashSettingsRow, dashSettingsError);
  // Super-admins are fully unlocked everywhere — no plan gating on Quick Access
  // (every tile available, nothing locked, no "Unlock more"), matching the nav
  // which already treats super-admins as having access to everything.
  const superAdmin = await isSuperAdmin();
  const dashTier = superAdmin ? 'plus' : tierForPlanLevel(famPlanLevel);
  const layouts = (layoutRows ?? []) as { feature_keys: string[]; scope: string; user_id: string | null }[];
  const myLayout = layouts.find((l) => l.scope === 'user' && l.user_id === ctx.user.id);
  const familyLayout = layouts.find((l) => l.scope === 'family');
  const savedKeys = effectiveSavedKeys(myLayout?.feature_keys ?? null, familyLayout?.feature_keys ?? null, dashSettings);
  const primaryButtons = resolvePrimary(savedKeys, dashTier);
  const primaryKeys = primaryButtons.map((f) => f.key);
  const availableButtons = availableFeatures(dashTier);
  const lockedButtons = lockedFeatures(dashTier);
  const canCustomize = canCustomizeDashboard(manager, dashSettings);

  // dayBounds.end, not a re-derived one: the family's day was resolved at the
  // top of this function and this is the same boundary the reads above used.
  const { overdue: overdueReminders, dueToday: dueTodayReminders } = reminderAttention(
    (dueReminderRows ?? []) as { remind_at: string | null; status: string }[], now, dayBounds.end,
  );

  // Personal double-bookings: detect per-assignee overlaps; a manager sees the
  // whole family's, everyone else just their own.
  const memberNameById = new Map((members ?? []).map((m) => [m.id, m.display_name]));
  const homeConflicts = detectConflicts((conflictEventRows ?? []) as ConflictEvent[])
    .filter((c) => manager || c.assigneeId === myMemberId)
    .map((c) => ({ id: JSON.stringify([c.assigneeId, c.startsAt, c.occurrenceKeys ?? c.eventIds]), assigneeName: memberNameById.get(c.assigneeId) ?? null, count: c.eventIds.length, startsAt: c.startsAt }));

  const homeNeeds = buildHomeNeeds({
    approvals: (approvalRows ?? []) as ParentApprovalRow[],
    renewals: (renewalRows ?? []) as RenewalRow[],
    documents: (documentRows ?? []) as DocumentRow[],
    conflicts: homeConflicts,
    pendingApprovals: pendingApprovals ?? 0,
    overdueMeds: (overdueMedsCount ?? 0) > 0,
    overdueReminders,
    dueTodayReminders,
    pendingChores: pendingChores ?? 0,
    lowGrocery: !groceryUnavailable && (groceryCount ?? 0) > 0,
    openTodos: openTodos ?? 0,
    now,
    // A document's expiry is a DATE, counted against the family's day.
    todayKey,
    // A money approval's amount and the words around it, in this reader's locale.
    reader: { locale: locale.code, t },
    aiApprovals: aiApprovals.map((a) => ({ id: a.id, title: a.title, runId: a.runId, priority: a.priority ?? null, requestedAt: a.requestedAt, expiresAt: a.expiresAt })),
    awaitingRuns: activeRuns as AwaitingRunRow[],
    recommendations,
  });
  const needs = topNeeds(homeNeeds, 5);
  // With a source unread, "nothing needs you" is a claim nobody checked.
  const needsUnknown = conflictsUnavailable || groceryUnavailable;
  const needsHeader = needsUnknown ? t('needsAttention.needsYourAttention') : needsHeadline(summarizeNeeds(homeNeeds));

  // `||`, not `??`: an empty display name is no name, and "Good afternoon, ."
  // is what `??` let through. With no name at all the greeting has none.
  const first = (me.display_name?.trim() || ctx.user.email?.split('@')[0] || '').split(' ')[0];
  const today = buildToday({
    events: (todayEvents ?? []) as TodayEventRow[],
    todos: (todosDueRes.data ?? []) as TodayTodoRow[],
    chores: choresDue,
    reminders: (dueReminderRows ?? []) as TodayReminderRow[],
    choreTitles: Object.fromEntries((choreDefs ?? []).map((c) => [c.id, c.title])),
    todayKey, tz, now,
  });
  const hasEvents = today.schedule.length > 0 || today.tasks.length > 0;

  // "Coming Up" merges this week's calendar events and timed reminders.
  const upcomingItems = mergeUpcoming(
    upcomingEvents,
    (weekReminderRows ?? []) as { id: string; title: string; remind_at: string | null }[],
    5,
  );
  const hasUpcoming = upcomingItems.length > 0;

  // ── T3: outcome-first home. When the page would otherwise be empty (nothing
  // needs you, nothing today), compute an OUTCOME — how ready the week is, the
  // next best getting-started steps, and dinner ideas — instead of a bland
  // "all caught up" void. Reuses the onboarding first-brief engine so home + the
  // first-run screen tell the same story.
  // The outcome scores the week from these counts ("Start a grocery list"), so
  // it waits for a grocery count that was read.
  const showOutcome = !todayUnavailable && !upcomingUnavailable && !conflictsUnavailable && !groceryUnavailable && needs.shown.length === 0 && !hasEvents;
  let homeBrief: ReturnType<typeof buildHomeBrief> | null = null;
  if (showOutcome) {
    const { data: dinnerRows } = await supabase
      .from('meal_ideas').select('title, cuisine, effort, prep_minutes, description').eq('is_active', true).limit(200);
    const dinnerCandidates: DinnerIdea[] = (dinnerRows ?? []).map((r) => ({
      title: r.title, cuisine: r.cuisine, effort: r.effort as DinnerEffort, prepMinutes: r.prep_minutes, description: r.description ?? null,
    }));
    homeBrief = buildHomeBrief({
      timezone: tz,
      upcomingEvents: upcomingEvents.map((e) => ({ title: e.title ?? '', start: e.starts_at, end: e.ends_at,
        allDay: e.all_day, reference: e.reference, occurrenceKey: e.occurrenceKey,kind:e.kind,transparency:e.transparency,actualStartsAt:e.actualStartsAt,actualEndsAt:e.actualEndsAt,startDate:e.startDate,endDate:e.endDate })),
      dinnerCandidates,
      choresPending: pendingChores ?? 0,
      openTodos: openTodos ?? 0,
      groceryOpen: groceryCount ?? 0,
      memberCount: (members ?? []).length,
    }, now);

    // Persisted snapshots are paused; render the freshly computed outcome.
  }

  // ── T4: the one proactive "insight of the day". Build candidate insights from
  // the family's live signals, rank by impact, and surface exactly ONE above the
  // fold. Candidates are persisted to daily_insights so a dismissal sticks and the
  // next-best insight takes its place. All best-effort — never blocks the render.
  //
  // The rows are the HOUSEHOLD's (one per family, day and kind, 0141; any
  // member reads and writes them), and the candidates are built from THIS
  // reader's reads: a parent's hold a passport 0266 keeps from a child, an
  // insurance card that is the managers' and every member's clashes; a child's
  // only their own. Shown the top active row whoever wrote it, a child was
  // handed "Mum's passport expires in 6 days", and a child's visit rewrote the
  // household's clash for the day as theirs. Now only a parent's or an adult's
  // visit keeps the household's rows, and is shown them; anyone else's starts
  // a kind nobody has written today, marked as theirs, and is shown their own.
  let insightRow: { id: string; kind: string; title: string; detail: string; href: string; impact: number; alternatives: number } | null = null;
  try {
    const dayIso = new Date(todayStart.getTime() + 86400000).toISOString().slice(0, 10);
    const daysUntil = (iso: string) => Math.ceil((new Date(iso).getTime() - now.getTime()) / 86400000);
    const sources: InsightSources = {
      conflictsSoon: homeConflicts.map((c) => ({
        title: c.assigneeName ? `${c.assigneeName}’s day` : 'Two events',
        when: c.startsAt.slice(0, 10) === todayStart.toISOString().slice(0, 10) ? 'Today'
          : c.startsAt.slice(0, 10) === dayIso ? 'Tomorrow' : 'This week',
      })),
      homeworkDueTomorrow: ((homeworkRows ?? []) as { title: string; member_id: string | null }[])
        .map((h) => ({ title: h.title, who: h.member_id ? (memberNameById.get(h.member_id) ?? '')?.split(' ')[0] ?? null : null })),
      pendingApprovals: ((approvalRows ?? []) as ParentApprovalRow[]).length + (pendingApprovals ?? 0),
      overdueReminders: overdueReminders,
      renewalsSoon: ((renewalRows ?? []) as RenewalRow[])
        .map((r) => ({ title: r.title, days: daysUntil(r.expires_at) })).filter((r) => r.days >= 0),
      documentsSoon: ((documentRows ?? []) as DocumentRow[])
        // A DATE, counted from the family's day: the expiry day itself is 0.
        .filter((d) => d.expires_at).map((d) => ({ title: d.title, days: daysBetweenDayKeys(todayKey, (d.expires_at as string).slice(0, 10)) ?? -1 })).filter((d) => d.days >= 0),
      unplannedDinners: Math.max(0, 7 - Math.min(7, plannedDinnerCount ?? 0)),
      lowGrocery: groceryUnavailable ? undefined : groceryCount ?? 0,
      autopilotTop: openSuggestions[0] ? { title: openSuggestions[0].title, confidence: openSuggestions[0].confidence } : null,
    };
    const candidates = buildInsightCandidates(sources);
    if (candidates.length > 0) {
      const today = todayStart.toISOString().slice(0, 10);
      // Which kinds has the family already dismissed today? Never re-surface those.
      //
      // If that read fails, nothing may be written: an empty `blocked` set would
      // send every candidate to the upsert below, and its `status: 'active'`
      // would overwrite the rows the family dismissed — bringing back, on a bad
      // read, exactly what they asked not to see again today.
      const { data: existingIns, error: existingError } = await supabase.from('daily_insights')
        .select('kind, status').eq('family_id', familyId).eq('as_of_date', today);
      const blocked = new Set(((existingIns ?? []) as { kind: string; status: string }[]).filter((r) => r.status !== 'active').map((r) => r.kind));
      const toUpsert = existingError ? [] : candidates.filter((c) => !blocked.has(c.kind));
      if (toUpsert.length > 0) {
        const rows = toUpsert.map((c) => ({
          family_id: familyId, as_of_date: today, kind: c.kind,
          title: c.title, detail: c.detail, href: c.href, impact: c.impact,
          status: 'active', created_by: ctx.user.id,
          // Whose reading the row is: none (null) for the household's.
          member_id: manager ? null : myMemberId,
        }));
        // A parent's or an adult's reading is the household's and keeps the
        // day's row; anyone else's starts a kind nobody has written today and
        // leaves a row that is there as it is. Neither reports what it wrote:
        // the re-read below finds the rows there are.
        const { error: insightError } = await settle(manager
          ? supabase.from('daily_insights').upsert(rows, { onConflict: 'family_id,as_of_date,kind' })
          : supabase.from('daily_insights').upsert(rows, { onConflict: 'family_id,as_of_date,kind', ignoreDuplicates: true }));
        if (insightError) console.error('[home] daily_insights upsert failed', { message: insightError.message });
      }
      // Re-read active rows so the DB id (needed to dismiss) + persisted dismissals win.
      const { data: activeRows } = await supabase.from('daily_insights')
        .select('id, kind, title, detail, href, impact, member_id')
        .eq('family_id', familyId).eq('as_of_date', today).eq('status', 'active');
      const active = (activeRows ?? []) as { id: string; kind: string; title: string; detail: string | null; href: string | null; impact: number; member_id: string | null }[];
      const shown = manager
        // A parent or an adult is shown the household's insight of the day as
        // its rows keep it — never a row another member's narrower reading
        // started (member_id), which no household reading has rewritten.
        ? active
          .filter((r) => !r.member_id)
          // A row persisted earlier today says what its source said then: with that
          // source unread now, an old conflict or an old grocery count is not
          // shown as today's insight (a fresh candidate from it is already withheld).
          .filter((r) => (!conflictsUnavailable || r.kind !== 'conflict') && (!groceryUnavailable || r.kind !== 'grocery'))
          // `daily_insights.href` is writable by any family member (0141): a
          // link that would leave the app is not shown as Bubaly's insight.
          .map((r) => ({ id: r.id, kind: r.kind as InsightKind, title: r.title, detail: r.detail ?? '', href: inAppHref(r.href) ?? '/dashboard', impact: r.impact }))
        // Anyone else is shown their own reading, never a row's words, under
        // the day's active row of the same kind: its id is what a dismissal
        // marks, and a kind with no active row was dismissed today.
        : candidates.flatMap((c) => {
          const row = active.find((r) => r.kind === c.kind);
          return row ? [{ ...c, id: row.id }] : [];
        });
      const ranked = rankInsights(shown);
      const top = ranked[0];
      if (top) insightRow = { id: top.id, kind: top.kind, title: top.title, detail: top.detail, href: top.href, impact: top.impact, alternatives: Math.max(0, ranked.length - 1) };
    }
  } catch { /* daily_insights not migrated yet — skip the hero */ }

  // The way back into setup for a parent who left onboarding with "Finish
  // later" (or skipped it): shown to managers while something is still left,
  // for their first weeks. Any read that does not answer shows no card.
  const setupNudge = manager ? await loadFinishSetupNudge(ctx.user.id, familyId, now) : null;

  return (
    <div className="space-y-6 pb-32">
      {/* Greeting header */}
      <div className="flex items-start justify-between">
        <div>
          <p className="text-sm text-muted">{todayLabel(locale.code)}</p>
          <h1 className="mt-0.5 text-2xl font-bold sm:text-3xl">{phaseGreeting(dayPhase(new Date(), tz), t)}{first ? `, ${first}` : ''}.</h1>
        </div>
        <Link href="/dashboard/assistant" className="flex items-center gap-1.5 rounded-full bg-brand/10 px-3 py-1.5 text-xs font-semibold text-brand-text hover:bg-brand/20 transition">
          <Sparkles className="h-3.5 w-3.5" /> {t('aiHomeDashboard.askAi')}
        </Link>
      </div>

      {/* §16: one natural-language entry — a request becomes a run with a page. */}
      <AskBubaly variant="hero" />

      {setupNudge && (
        <Link href={FINISH_SETUP_HREF}
          className="flex items-center gap-3 rounded-2xl border border-brand/30 bg-brand/5 px-4 py-3 transition hover:border-brand/50 hover:bg-brand/10">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-brand/15 text-brand-text"><Rocket className="h-5 w-5" /></span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-semibold">{t('dashboardSetup.finishSettingUp')}</span>
            <span className="block text-xs text-muted">{t('dashboardSetup.finishSettingUpBody')}</span>
          </span>
          <span className="shrink-0 rounded-full bg-brand/15 px-2.5 py-1 text-xs font-bold tabular-nums text-brand-text">{t('dashboardSetup.scoreSetUp', { score: setupNudge.score })}</span>
          <ArrowRight className="h-4 w-4 shrink-0 text-muted" />
        </Link>
      )}

      {/* T4: the one proactive insight of the day, above the fold */}
      {insightRow && <InsightHero insight={insightRow} />}

      {/* Relationship reminder — gentle proactive nudge for an upcoming date */}
      {relReminder && (
        <Link href="/dashboard/relationship"
          className="flex items-center gap-3 rounded-2xl border border-rose-500/30 bg-rose-500/5 px-4 py-3 transition hover:bg-rose-500/10">
          <div className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-rose-500/15 text-rose-300"><Heart className="h-5 w-5" /></div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold">{relReminder.title} {formatCountdown(relReminder.days).toLowerCase()}</p>
            <p className="truncate text-xs text-muted">{milestoneLabel(relReminder) ?? 'Plan something special'} {t('aiHomeDashboard.tapForGiftIdeas')}</p>
          </div>
          <Sparkles className="h-4 w-4 shrink-0 text-rose-300" />
        </Link>
      )}

      {/* Family members strip */}
      {(members ?? []).length > 1 && (
        <div className="flex items-center gap-2 overflow-x-auto pb-1 no-scrollbar">
          {(members ?? []).map((m) => (
            <div key={m.id} className="flex shrink-0 flex-col items-center gap-1">
              <Avatar name={m.display_name ?? '?'} color={m.color ?? undefined} size={40} className="rounded-full" />
              <span className="text-[10px] text-muted max-w-[48px] truncate text-center">{(m.display_name ?? '?').split(' ')[0]}</span>
            </div>
          ))}
        </div>
      )}

      {/* Family Autopilot — Control Tower summary */}
      {showAutopilot && (
        <Link href="/dashboard/autopilot"
          className="block rounded-2xl border border-brand/20 bg-gradient-to-br from-brand/10 to-violet-500/5 p-5 transition hover:border-brand/40">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="grid h-9 w-9 place-items-center rounded-xl bg-brand/15">
                <Rocket className="h-5 w-5 text-brand-text" />
              </div>
              <div>
                <p className="text-sm font-bold">{t('aiHomeDashboard.familyAutopilot')}</p>
                <p className="text-xs text-muted">{t('aiHomeDashboard.bubalyIsWatchingOverToday')}</p>
              </div>
            </div>
            <ArrowRight className="h-4 w-4 text-brand-text" />
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2">
            <div className="flex items-center gap-2">
              <Gauge className={cn('h-4 w-4', autopilotProbability >= 85 ? 'text-emerald-400' : autopilotProbability >= 60 ? 'text-amber-400' : 'text-rose-400')} />
              <span className="text-lg font-black">{autopilotProbability}%</span>
              <span className="text-[11px] text-muted">{t('aiHomeDashboard.onTrack')}</span>
            </div>
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-emerald-400" />
              <span className="text-lg font-black">{autopilotHandled}</span>
              <span className="text-[11px] text-muted">handled</span>
            </div>
            {openSuggestions.length > 0 && (
              <div className="flex items-center gap-2">
                <Bell className="h-4 w-4 text-amber-400" />
                <span className="text-lg font-black">{openSuggestions.length}</span>
                <span className="text-[11px] text-muted">{t('aiHomeDashboard.toReview')}</span>
              </div>
            )}
          </div>

          {topSuggestions.length > 0 && (
            <div className="mt-4 space-y-1.5 border-t border-border/40 pt-3">
              {topSuggestions.map((s) => (
                <div key={s.id} className="flex items-center gap-2 text-xs">
                  <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', s.urgency === 3 ? 'bg-rose-400' : s.urgency === 2 ? 'bg-amber-400' : 'bg-muted')} />
                  <span className="truncate text-fg/90">{s.title}</span>
                </div>
              ))}
            </div>
          )}
        </Link>
      )}

      {/* Front Desk + Communications + Concierge widgets */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {offered('/dashboard/front-desk') && <Link href="/dashboard/front-desk"
          className="flex items-center gap-3 rounded-2xl border border-border bg-surface/40 p-4 transition hover:bg-elevated hover:border-brand/20">
          <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-green-500/10">
            <PhoneCall className="h-5 w-5 text-green-400" />
          </div>
          <div className="min-w-0">
            <p className="text-sm font-semibold">{t('aiHomeDashboard.frontDesk')}</p>
            <p className="truncate text-xs text-muted">
              {(unreadCallsCount ?? 0) > 0 ? `${unreadCallsCount} new call${unreadCallsCount === 1 ? '' : 's'}` : 'All calls handled'}
            </p>
          </div>
          {(unreadCallsCount ?? 0) > 0 && (
            <span className="ml-auto flex h-5 w-5 items-center justify-center rounded-full bg-green-500 text-[10px] font-bold text-white shrink-0">
              {unreadCallsCount}
            </span>
          )}
        </Link>}
        {offered('/dashboard/inbox') && <Link href="/dashboard/inbox"
          className="flex items-center gap-3 rounded-2xl border border-border bg-surface/40 p-4 transition hover:bg-elevated hover:border-brand/20">
          <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-blue-500/10">
            <MessageSquare className="h-5 w-5 text-blue-400" />
          </div>
          <div className="min-w-0">
            <p className="text-sm font-semibold">{t('aiHomeDashboard.inbox')}</p>
            <p className="text-xs text-muted">
              {(unreadCommsCount ?? 0) > 0 ? `${unreadCommsCount} unread` : 'No new messages'}
            </p>
          </div>
          {(unreadCommsCount ?? 0) > 0 && (
            <span className="ml-auto flex h-5 w-5 items-center justify-center rounded-full bg-blue-500 text-[10px] font-bold text-white shrink-0">
              {unreadCommsCount}
            </span>
          )}
        </Link>}
        <Link href="/dashboard/concierge"
          className="flex items-center gap-3 rounded-2xl border border-border bg-surface/40 p-4 transition hover:bg-elevated hover:border-brand/20">
          <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-violet-500/10">
            <Plane className="h-5 w-5 text-violet-400" />
          </div>
          <div className="min-w-0">
            <p className="text-sm font-semibold">{t('aiHomeDashboard.concierge')}</p>
            <p className="truncate text-xs text-muted">
              {concierge.length > 0 ? concierge[0].title : 'Plan something fun'}
            </p>
          </div>
        </Link>
      </div>

      {/* §16 Needs Your Attention — one ranked queue, decisions made in place */}
      {conflictsUnavailable && calendarNotice('homeCalendar.conflictsUnavailable')}
      {groceryUnavailable && calendarNotice('aiHomeDashboard.groceryUnavailable')}
      {(!needsUnknown || needs.shown.length > 0) && <NeedsAttention
        items={needs.shown}
        more={needs.more}
        headline={needsHeader}
        approvals={Object.fromEntries(aiApprovals.map((a) => [a.id, a]))}
        moneyApprovalKinds={Object.fromEntries(((approvalRows ?? []) as ParentApprovalRow[]).map((a) => [a.id, a.kind]))}
        // A recommendation's body is the planner's reasoning, which can touch
        // money or documents: the managers' to read, as they decide it.
        recommendationBodies={manager ? Object.fromEntries(recommendations.map((r) => [r.id, r.body])) : {}}
        canDecide={manager}
      />}

      {/* §16 Bubaly Is Working On — live from Realtime after the first paint */}
      <WorkingOn familyId={familyId} initial={workingRuns} historyHref="/dashboard/concierge/runs" />

      {/* §16 Today — the unified schedule plus what is owed by today */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sun className="h-4 w-4 text-amber-400" aria-hidden />
            <h2 className="text-sm font-semibold text-muted uppercase tracking-wide">{t('aiHomeDashboard.today')}</h2>
          </div>
          <Link href="/dashboard/calendar" className="text-xs font-semibold text-brand-text hover:underline">{t('aiHomeDashboard.viewAll')}</Link>
        </div>
        {todayUnavailable && calendarNotice('homeCalendar.todayUnavailable')}
        {!todayUnavailable && !hasEvents && (
          <p className="rounded-2xl border border-dashed border-border px-4 py-5 text-center text-sm text-muted">{t('aiHomeDashboard.aClearDayNothingScheduledAnd')}</p>
        )}
        {today.schedule.length > 0 && (
          <ul className="space-y-2" aria-label={t('aiHomeDashboard.todaysSchedule')}>
            {today.schedule.map((item) => (
              <li key={item.key}>
                <Link href={item.href} className="flex min-h-[44px] items-center gap-3 rounded-2xl border border-border bg-surface/40 px-4 py-3 transition hover:bg-elevated focus-ring">
                  <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-blue-500/10">
                    {item.kind === 'reminder' ? <Bell className="h-4 w-4 text-sky-400" aria-hidden /> : <Clock className="h-4 w-4 text-blue-400" aria-hidden />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold">{item.title}</p>
                    <p className="text-xs text-muted">{item.kind === 'event' ? (item.allDay ? t('calendar.allDay') : calendarLabel(item.at)) : fmtTime(item.at)}</p>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
        {today.tasks.length > 0 && (
          <ul className="space-y-1.5" aria-label={t('aiHomeDashboard.dueToday')}>
            {today.tasks.map((item) => {
              const overdue = item.bucket === 'overdue';
              return (
                <li key={item.key}>
                  <Link href={item.href} className="flex min-h-[44px] items-center gap-3 rounded-xl border border-border/60 bg-surface/20 px-4 py-2.5 transition hover:bg-elevated focus-ring">
                    <span className={cn('h-4 w-4 shrink-0 rounded-full border-2', overdue ? 'border-rose-400/70' : 'border-emerald-400/60')} aria-hidden />
                    <span className="min-w-0 flex-1 truncate text-sm">{item.title}</span>
                    <span className={cn('shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-semibold', overdue ? 'bg-rose-500/15 text-rose-400' : 'bg-amber-500/15 text-amber-400')}>{item.reason}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Upcoming this week */}
      {(hasUpcoming || upcomingUnavailable) && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Calendar className="h-4 w-4 text-blue-400" />
              <h2 className="text-sm font-semibold text-muted uppercase tracking-wide">{t('aiHomeDashboard.comingUp')}</h2>
            </div>
            <Link href="/dashboard/calendar" className="text-xs font-semibold text-brand-text hover:underline">{t('aiHomeDashboard.calendar')}</Link>
          </div>
          {upcomingUnavailable && calendarNotice('homeCalendar.upcomingUnavailable')}
          <div className="space-y-1.5">
            {upcomingItems.map((item) => (
              <Link key={item.key} href={item.kind === 'reminder' ? '/dashboard/reminders' : '/dashboard/calendar'}
                className="flex items-center gap-3 rounded-xl border border-border/60 bg-surface/20 px-4 py-2.5 transition hover:bg-elevated">
                {item.kind === 'reminder'
                  ? <Bell className="h-4 w-4 shrink-0 text-sky-400" />
                  : <Calendar className="h-4 w-4 shrink-0 text-muted" />}
                <span className="flex-1 truncate text-sm">{item.title}</span>
                <span className="text-xs text-muted">
                  {item.kind === 'event'
                    ? calendarLabel(item.at, true, item.allDay)
                    : new Date(item.at).toLocaleDateString(locale.code, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
                </span>
              </Link>
            ))}
          </div>
        </div>
      )}

      {/* §16 Completed By Bubaly — recent outcomes, partial ones labelled honestly */}
      <CompletedByBubaly items={completedItems} error={completedError} historyHref="/dashboard/concierge/runs?state=done" retryHref="/dashboard" />

      {/* Customizable, tier-aware quick actions */}
      <DashboardQuickActions
        fixed={FIXED_FEATURES}
        primaryKeys={primaryKeys}
        available={availableButtons}
        locked={lockedButtons}
        canCustomize={canCustomize}
        // Withheld when the settings read failed. FamilySettingsModal PREFILLS a
        // parent's two toggles from `settings`, so the assumed shape would let
        // one Save persist a policy nobody chose; without it there is no Family
        // button and no "Set by a parent" caption either (quick-actions.tsx).
        // canManage goes too, for "Set family default": it publishes the
        // editor's tiles to every member, and those tiles were picked by
        // effectiveSavedKeys under a lock flag we did not read — in a locked
        // family that is this parent's own personal layout, not the family
        // default they would think they were editing.
        canManage={manager && !dashSettingsUnknown}
        settings={dashSettingsUnknown ? undefined : dashSettings}
      />

      {/* T3: Outcome-first home — a real "here's your week + next steps + dinners"
          instead of an empty "all caught up" card. */}
      {showOutcome && homeBrief && (
        <HomeOutcomeCard homeBrief={homeBrief} locale={locale.code} t={t} />
      )}

      {/* AI nudge */}
      <Link href="/dashboard/assistant"
        className="flex items-center gap-4 rounded-2xl border border-brand/20 bg-gradient-to-r from-brand/10 to-violet-500/10 p-5 transition hover:border-brand/40">
        <div className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-brand/20">
          <Sparkles className="h-6 w-6 text-brand-text" />
        </div>
        <div className="flex-1">
          <p className="font-semibold">{t('aiHomeDashboard.askYourAiChiefOfStaff')}</p>
          <p className="mt-0.5 text-xs text-muted">{t('aiHomeDashboard.planMealsResolveScheduleConflictsDraft')}</p>
        </div>
        <ArrowRight className="h-5 w-5 shrink-0 text-brand-text" />
      </Link>
    </div>
  );
}
