import 'server-only';
// lib/bubaly-home/load.ts — everything the Bubaly Bot home (/home) shows, read
// once on the server.
//
// It reads the same sources, through the same lib/ helpers, as the classic
// /home (app/(app)/home/page.tsx, still served at ?view=classic): today's
// schedule and what is due (buildToday), what needs a person (buildHomeNeeds →
// topNeeds), what Bubaly is working on (workingRunsFrom) and has done
// (loadCompletedByBubaly). The classic page keeps its own inline copy of these
// queries on purpose: a dozen source-shape tests pin that file (its await
// count, the order of its reads), and moving its body would break them for no
// gain to the families reading it.
//
// The rules are the classic page's:
//  - "Today" is the FAMILY's day (its timezone), never the server's.
//  - Every read is family-scoped and captures its error. A failed read logs and
//    degrades its own section; it never takes the page down, and it never turns
//    into good news ("Nothing needs you" is only said when every source of that
//    list answered).
//  - Reads that depend on nothing else go out together: three waits in all.
import { requireUserContext } from '@/lib/supabase/auth';
import { createServer } from '@/lib/supabase/server';
import { settleAll } from '@/lib/supabase/settle';
import { isManager, type MemberRole } from '@/lib/constants/roles';
import { createFormat, firstName } from '@/lib/utils/format';
import { translate } from '@/lib/i18n/messages';
import { getLocaleContext, getTranslations } from '@/lib/i18n/server';
import { dayPhase, type DayPhase } from '@/lib/home/time-of-day';
import { roleGreeting, roleSurface } from '@/lib/ui/role-surface';
import {
  buildToday, workingRunsFrom, WORKING_RUN_STATES,
  type CompletedItem, type TodayChoreRow, type TodayEventRow, type TodayReminderRow, type TodayTodoRow,
  type WorkingRun, type WorkingRunRow, type WorkingStepRow,
} from '@/lib/home/today';
import { loadCompletedByBubaly } from '@/lib/home/completed';
import { buildHomeNeeds } from '@/lib/home/needs-build';
import { needsHeadline, summarizeNeeds, topNeeds, type NeedItem } from '@/lib/home/needs-attention';
import type { AwaitingRunRow, ParentApprovalRow, RecommendationRow } from '@/lib/home/needs-sources';
import type { ApprovalCardData } from '@/lib/approvals/card-data';
import { listPending } from '@/lib/services/approvals';
import { suggestionReminderKey, suggestionSourceTag } from '@/lib/services/autopilot';
import { readVisibleReminders, reminderCardsReader } from '@/lib/autopilot/reminder-cards';
import { dayKeyInTz, scopeFromUserContext, zonedDayBoundsMs } from '@/lib/services/scope';
import { loadScheduleIntelligence } from '@/lib/schedule/intelligence-server';
import { instantCalendarBounds } from '@/lib/briefing/calendar-window';
import { readDisplayCalendarOccurrences } from '@/lib/calendar/display-occurrences';
import { projectCalendarDay } from '@/lib/calendar/consumer-spans';
import { resolveBubalyEngine } from '@/lib/bubaly-bot/engine';
import type { BubalyEngine } from '@/lib/bubaly-bot/types';
import {
  buildStatusLine, buildSuggestions, pickNext, toHomeTodayItem,
  type HomeCounts, type HomeMember, type HomeNext, type HomeSuggestion, type HomeTodayItem,
} from './compose';

export {
  buildStatusLine, buildSuggestions, pickNext, shortLabel, toHomeTodayItem,
  type HomeCounts, type HomeMember, type HomeNext, type HomeSuggestion, type HomeTodayItem,
} from './compose';

export type BubalyHomeData = {
  familyId: string;
  memberFirstName: string;
  role: MemberRole;
  manager: boolean;
  kid: boolean;
  phase: DayPhase;
  greeting: string;
  engine: BubalyEngine;
  statusLine: string;
  suggestions: HomeSuggestion[];
  next: HomeNext | null;
  needs: {
    items: NeedItem[];
    more: number;
    headline: string;
    total: number;
    unavailable: boolean;
    approvals: Record<string, ApprovalCardData>;
    moneyApprovalKinds: Record<string, string>;
    recommendationBodies: Record<string, string | null>;
  };
  today: {
    schedule: HomeTodayItem[];
    tasks: HomeTodayItem[];
    scheduleUnavailable: boolean;
    dueUnavailable: boolean;
    insightsUnavailable: boolean;
  };
  working: WorkingRun[];
  completed: { items: CompletedItem[]; error: string | null };
  members: HomeMember[];
  counts: HomeCounts;
};

export async function loadBubalyHome(): Promise<BubalyHomeData> {
  const [t, { locale, messages: catalogue }, ctx, supabase] = await Promise.all([
    getTranslations(), getLocaleContext(), requireUserContext(), createServer(),
  ]);
  const familyId = ctx.active.familyId;
  const me = ctx.active.member;
  const role = ctx.active.role;
  const manager = isManager(role);
  const kid = roleSurface(role).tone === 'kid';
  const now = new Date();
  const nowMs = now.getTime();
  const tz = ctx.active.family.timezone || 'UTC';
  // Clock times printed in the FAMILY's zone, from the catalogue already read.
  const { fmtTime } = createFormat(locale.code, (key, params) => translate(catalogue, key, params), tz);
  const todayKey = dayKeyInTz(now, tz);
  const dayBounds = zonedDayBoundsMs(todayKey, tz);
  const todayStart = new Date(dayBounds.start);
  const todayEnd = new Date(dayBounds.end);
  const dayEndIso = todayEnd.toISOString();
  const phase = dayPhase(now, tz);
  // Empty when there is no name: roleGreeting then uses the catalogue's word for "there".
  const memberFirstName = (me.display_name?.trim() || ctx.user.email?.split('@')[0] || '').split(' ')[0];

  // Started first, awaited with the batch: leave-by and clash notes for today's events.
  const schedulePromise = loadScheduleIntelligence(supabase, { familyId, tz, now, fromMs: dayBounds.start, toMs: dayBounds.end })
    .catch((cause) => {
      console.error('[bubaly-home] schedule intelligence threw', cause);
      return { ok: false as const, error: String(cause) };
    });

  const [engine, aiApprovalsRes, completedRes, scheduleRes, [
    membersRes, todayEventsRes, todosDueRes, choresDueRes, remindersDueRes, dinnerRes,
    activeRunsRes, recsRes, moneyApprovalsRes, choreSignoffRes, overdueRemindersRes,
  ]] = await Promise.all([
    // Which engine answers the composer. A failure is "offline", said plainly
    // by the conversation, never a silent dead composer.
    resolveBubalyEngine(familyId).catch((cause): BubalyEngine => {
      console.error('[bubaly-home] engine resolution threw', cause);
      return 'offline';
    }),
    // ServiceResults, so outside settleAll (it substitutes a { data, error }
    // shape that has no `ok` to branch on); each keeps its own fallback.
    listPending(scopeFromUserContext(ctx, supabase)).catch((cause) => {
      console.warn('[bubaly-home] pending AI approvals read threw', cause);
      return { ok: false as const, error: String(cause) };
    }),
    loadCompletedByBubaly(supabase, familyId, { now, limit: 6, viewer: { role, memberId: me.id } }).catch((cause) => {
      console.error('[bubaly-home] completed-by-Bubaly read threw', cause);
      return { ok: false as const, error: String(cause) };
    }),
    schedulePromise,
    settleAll([
      supabase.from('family_members').select('id, display_name, color, role, user_id')
        .eq('family_id', familyId).eq('is_active', true).order('created_at').limit(12),
      // Series included: a weekly practice is on Today every week.
      readDisplayCalendarOccurrences(supabase, familyId,
        instantCalendarBounds(todayStart.toISOString(), new Date(todayEnd.getTime() - 1).toISOString(), tz), tz, { overlap: true }),
      supabase.from('todo_items').select('id, title, due_date, priority, assigned_to_id')
        .eq('family_id', familyId).eq('is_done', false).lte('due_date', todayKey).order('due_date', { ascending: true }).limit(20),
      supabase.from('chore_assignments').select('id, chore_id, member_id, status, due_at')
        .eq('family_id', familyId).in('status', ['todo', 'in_progress']).lt('due_at', dayEndIso).order('due_at', { ascending: true }).limit(20),
      // A reminder an Autopilot card made is listed only to the card's readers,
      // exactly as the classic page and the dashboard list it.
      readVisibleReminders((from, to) => supabase.from('family_reminders').select('id, title, remind_at, member_id, priority, idempotency_key, tags')
        .eq('family_id', familyId).eq('status', 'active').not('remind_at', 'is', null).lte('remind_at', dayEndIso)
        .order('remind_at', { ascending: true }).order('id').range(from, to),
      { limit: 20, viewer: { role, memberId: me.id }, cards: reminderCardsReader(supabase, familyId, {
        keyOf: (cardId) => suggestionReminderKey(familyId, cardId),
        sourceTagOf: suggestionSourceTag,
        onError: (error) => console.error('[bubaly-home] autopilot reminder cards read failed', error),
      }) }),
      // Tonight's dinner, for the "Plan dinner tonight" chip.
      supabase.from('meal_plans').select('plan_date, meal_id')
        .eq('family_id', familyId).eq('meal_type', 'dinner').eq('plan_date', todayKey).limit(5),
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
      supabase.from('family_reminders').select('id', { count: 'exact', head: true })
        .eq('family_id', familyId).eq('status', 'active').not('remind_at', 'is', null).lt('remind_at', now.toISOString()),
    ]),
  ]);

  for (const [label, res] of [
    ['members', membersRes], ['today events', todayEventsRes], ['todos due', todosDueRes], ['chores due', choresDueRes],
    ['reminders due', remindersDueRes], ['dinner tonight', dinnerRes], ['active runs', activeRunsRes],
    ['recommendations', recsRes], ['money approvals', moneyApprovalsRes], ['chore sign-offs', choreSignoffRes],
    ['overdue reminders', overdueRemindersRes],
  ] as const) {
    if (res.error) console.error(`[bubaly-home] ${label} read failed`, res.error);
  }
  if (!aiApprovalsRes.ok) console.error('[bubaly-home] pending AI approvals read failed', aiApprovalsRes.error);

  // Second wave: what the first one referenced. Each short-circuits on an empty list.
  const activeRuns = (activeRunsRes.data ?? []) as WorkingRunRow[];
  const activePlanIds = activeRuns.map((r) => r.plan_id).filter((x): x is string => !!x);
  const choresDue = (choresDueRes.data ?? []) as TodayChoreRow[];
  const choreIds = [...new Set(choresDue.map((c) => c.chore_id))];
  const [stepsRes, choreDefsRes] = await settleAll([
    activePlanIds.length
      ? supabase.from('ai_plan_steps').select('plan_id, status').eq('family_id', familyId).in('plan_id', activePlanIds)
      : Promise.resolve({ data: [] as WorkingStepRow[], error: null }),
    choreIds.length
      ? supabase.from('chores').select('id, title').in('id', choreIds).eq('family_id', familyId)
      : Promise.resolve({ data: [] as { id: string; title: string }[], error: null }),
  ]);
  if (stepsRes.error) console.error('[bubaly-home] active run steps read failed', stepsRes.error);
  if (choreDefsRes.error) console.error('[bubaly-home] chore titles read failed', choreDefsRes.error);
  const working = workingRunsFrom(activeRuns, (stepsRes.data ?? []) as WorkingStepRow[]);
  const choreTitles = Object.fromEntries(((choreDefsRes.data ?? []) as { id: string; title: string }[]).map((c) => [c.id, c.title]));

  // ── Needs your OK ──────────────────────────────────────────────────────────
  const aiApprovals = aiApprovalsRes.ok ? aiApprovalsRes.data : [];
  const recommendations = (recsRes.data ?? []) as (RecommendationRow & { body: string | null })[];
  const moneyApprovals = (moneyApprovalsRes.data ?? []) as ParentApprovalRow[];
  const overdueReminders = overdueRemindersRes.error ? null : (overdueRemindersRes.count ?? 0);
  const homeNeeds = buildHomeNeeds({
    approvals: moneyApprovals,
    renewals: [], documents: [], conflicts: [],
    pendingApprovals: choreSignoffRes.error ? 0 : (choreSignoffRes.count ?? 0),
    overdueMeds: false,
    overdueReminders: overdueReminders ?? 0,
    dueTodayReminders: 0,
    pendingChores: 0, lowGrocery: false, openTodos: 0,
    now,
    reader: { locale: locale.code, t },
    aiApprovals: aiApprovals.map((a) => ({ id: a.id, title: a.title, runId: a.runId, priority: a.priority ?? null, requestedAt: a.requestedAt, expiresAt: a.expiresAt })),
    awaitingRuns: activeRuns as AwaitingRunRow[],
    recommendations,
  });
  const needsSummary = summarizeNeeds(homeNeeds);
  const top = topNeeds(homeNeeds, 5);
  const needsUnavailable = !aiApprovalsRes.ok || overdueReminders === null
    || [activeRunsRes, recsRes, moneyApprovalsRes, choreSignoffRes].some((res) => res.error);

  // ── Today ──────────────────────────────────────────────────────────────────
  let scheduleUnavailable = !!todayEventsRes.error;
  let todayEvents: TodayEventRow[] = [];
  try { todayEvents = projectCalendarDay(todayEventsRes.data ?? [], todayKey, tz).slice(0, 12) as TodayEventRow[]; }
  catch (cause) { scheduleUnavailable = true; console.error('[bubaly-home] today projection failed', cause); }
  const dueUnavailable = !!(todosDueRes.error || choresDueRes.error || remindersDueRes.error);
  const today = buildToday({
    events: todayEvents,
    todos: (todosDueRes.data ?? []) as TodayTodoRow[],
    chores: choresDue,
    reminders: (remindersDueRes.data ?? []) as TodayReminderRow[],
    choreTitles,
    todayKey, tz, now,
    ...(scheduleRes.ok ? { insights: scheduleRes.data.byEvent } : {}),
  });
  const railFormat = { time: (iso: string) => fmtTime(iso), t, allDay: t('bubalyHome.today.allDay') };
  const next = scheduleUnavailable ? null : pickNext(today.schedule, nowMs);

  // ── Words ──────────────────────────────────────────────────────────────────
  const statusLine = buildStatusLine({
    needsTotal: needsSummary.total, needsUnavailable, next, overdue: dueUnavailable ? 0 : today.overdue, manager,
  }, t, fmtTime);
  const overdueTask = today.tasks.find((task) => task.bucket === 'overdue') ?? null;
  const dinnerPlanned = dinnerRes.error ? null : ((dinnerRes.data ?? []) as { meal_id: string | null }[]).some((p) => !!p.meal_id);
  const suggestions = buildSuggestions({
    kid, manager, phase, needsTotal: needsSummary.total, next,
    overdueTask: overdueTask ? { title: overdueTask.title } : null, dinnerPlanned,
  }, t, fmtTime);

  const members = ((membersRes.data ?? []) as { id: string; display_name: string | null; color: string | null; role: string; user_id: string | null }[])
    .filter((m) => (m.display_name ?? '').trim())
    .map((m) => ({ id: m.id, name: firstName(m.display_name), color: m.color, role: m.role, isMe: m.id === me.id }))
    // You first, then the family in the order they joined.
    .sort((a, b) => Number(b.isMe) - Number(a.isMe));

  const completedItems = completedRes.ok ? completedRes.data : [];
  const completedError = completedRes.ok ? null : completedRes.error;

  return {
    familyId,
    memberFirstName,
    role,
    manager,
    kid,
    phase,
    greeting: roleGreeting(role, memberFirstName, phase, t),
    engine,
    statusLine,
    suggestions,
    next,
    needs: {
      items: top.shown,
      more: top.more,
      headline: needsHeadline(needsSummary),
      total: needsSummary.total,
      unavailable: needsUnavailable,
      approvals: Object.fromEntries(aiApprovals.map((a) => [a.id, a])),
      moneyApprovalKinds: Object.fromEntries(moneyApprovals.map((a) => [a.id, a.kind])),
      // A recommendation's reasoning can touch money or documents: the managers' to read.
      recommendationBodies: manager ? Object.fromEntries(recommendations.map((r) => [r.id, r.body])) : {},
    },
    today: {
      schedule: today.schedule.map((item) => toHomeTodayItem(item, railFormat, nowMs)),
      tasks: today.tasks.map((item) => toHomeTodayItem(item, railFormat, nowMs)),
      scheduleUnavailable,
      dueUnavailable,
      insightsUnavailable: !scheduleRes.ok,
    },
    working,
    completed: { items: completedItems, error: completedError },
    members,
    counts: {
      needs: needsUnavailable && needsSummary.total === 0 ? null : needsSummary.total,
      today: scheduleUnavailable && dueUnavailable ? null : today.schedule.length + today.tasks.length,
      working: working.length,
      done: completedError ? null : completedItems.length,
    },
  };
}
