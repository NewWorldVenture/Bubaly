import type { Metadata } from 'next';
import { dayKeyInZone } from '@/lib/schedule/zoned';
import { getTranslations } from '@/lib/i18n/server';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { BotCatalog, BotCatalogLink } from '@/components/bots/bot-hierarchy';
import { getUserContext, requireUserContext } from '@/lib/supabase/auth';
import { settle } from '@/lib/supabase/settle';
import { createServer } from '@/lib/supabase/server';
import { AgentsModule } from '@/components/modules/agents-module';
import { runAllAgents, type AgentContext, type AgentItem } from '@/lib/agents/roster';
import { loadFamilyContext } from '@/lib/reasoning/context';
import { reasoningInsights } from '@/lib/reasoning/insights';
import { birthdayCountdown } from '@/lib/moments/birthdays';
import type { Tables } from '@/lib/database.types';
import { ErrorState } from '@/components/ui/states';
import { addDaysToDayKey, dayKeyInTz } from '@/lib/services/scope';
import { readOnOpenGroceryLists } from '@/lib/services/groceries';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t('navLabel.familyAssistant') };
}
export const dynamic = 'force-dynamic';

const HOUR = 3_600_000;

/** Count-only query → number (0 on any error, so a missing table never breaks the page). */
type CountResult = { value: number; error: unknown | null };

/**
 * TEN of the fifteen reads in this page's batch go through here, and until now
 * this bare `await q` was what made them unsettled. A Supabase builder rejects
 * only on a transport failure — DNS, TCP, TLS, a timed-out fetch — and inside
 * Promise.all one rejection rejects the batch, so a single unreachable table
 * took the whole page to the error boundary while the four settle()d reads
 * beside it were written to survive exactly that.
 *
 * It is worth naming why no sweep found this: the other unsettled batches in
 * this repo were spotted by looking for a bare `supabase.from(` inside a
 * Promise.all. Here the call sites all read `count(supabase.from(...))`, which
 * looks wrapped, and the thing that fails to settle is one `await` in a helper
 * three dozen lines away. settle()'s SettledFallback already carries
 * `count: null`, so it lands in the shape this function returns.
 */
async function count(q: PromiseLike<{ count: number | null; error: unknown }>): Promise<CountResult> {
  const { count: n, error } = await settle(q);
  return { value: n ?? 0, error: error ?? null };
}

async function ReadFailure() {
  const t = await getTranslations();
  return (
    <div className="module-page space-y-4">
      <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{t('agents.familyAssistant')}</h1>
      <BotCatalogLink href="/dashboard/agents" t={t} />
      <ErrorState message={t('agents.couldNotLoadFamilyAssistant')} />
      <Link href="/dashboard/agents" className="text-sm font-medium text-brand-text underline">{t('agents.refreshFamilyAssistant')}</Link>
    </div>
  );
}

type Params = { searchParams: Promise<{ view?: string | string[] }> };

export default async function AgentsPage({ searchParams }: Params) {
  if ((await searchParams).view === 'bots') {
    const viewer = await getUserContext();
    if (!viewer) redirect('/login');
    if ('needsFamily' in viewer) redirect('/dashboard/agents');
    const t = await getTranslations();
    return <BotCatalog backHref="/dashboard/agents" t={t} />;
  }

  const ctx = await requireUserContext();
  const familyId = ctx.active.familyId;
  const supabase = await createServer();

  // `todayKey` and the day keys derived from it are compared against DATE
  // columns (plan_date, due_date, expires_at, start_date), which hold the
  // family's calendar day — so they are resolved in the family's zone. The
  // `starts_at` window below stays an instant comparison and is unaffected.
  const now = new Date();
  const iso = now.toISOString();
  const tz = ctx.active.family.timezone || 'UTC';
  const todayKey = dayKeyInTz(now, tz);
  const dayStart = `${todayKey}T00:00:00Z`;
  const weekEnd = new Date(now.getTime() + 7 * 86_400_000);
  const weekEndKey = addDaysToDayKey(todayKey, 7);
  const in14 = addDaysToDayKey(todayKey, 14);
  const in30 = new Date(now.getTime() + 30 * 86_400_000).toISOString();

  const [
    weekEvents, mealPlans, members, activityRows,
    openGrocery, billsDueSoon, subscriptions, overdueChores, expiringDocs, maintenanceDue,
    upcomingTrips, pendingApprovals, newMemories,
  ] = await Promise.all([
    settle(supabase.from('calendar_events').select('id, title, starts_at, ends_at, all_day, assignee_id, category')
      .eq('family_id', familyId).gte('starts_at', dayStart).lte('starts_at', weekEnd.toISOString()).order('starts_at').limit(500)),
    settle(supabase.from('meal_plans').select('plan_date, meal_type').eq('family_id', familyId)
      .gte('plan_date', todayKey).lt('plan_date', weekEndKey)),
    settle(supabase.from('family_members').select('birthday').eq('family_id', familyId)),
    settle(supabase.from('agent_activity').select('*').eq('family_id', familyId).eq('status', 'active').order('created_at', { ascending: false }).limit(200)),
    // Only lists the family has not archived (readOnOpenGroceryLists).
    count(readOnOpenGroceryLists(supabase, familyId, (lists) => supabase.from('grocery_items').select('id', { count: 'exact', head: true }).eq('family_id', familyId).in('list_id', lists).eq('is_checked', false))),
    count(supabase.from('bills').select('id', { count: 'exact', head: true }).eq('family_id', familyId).neq('status', 'paid').lte('due_date', in14)),
    count(supabase.from('subscriptions_tracked').select('id', { count: 'exact', head: true }).eq('family_id', familyId).in('status', ['active', 'trial'])),
    count(supabase.from('chore_assignments').select('id', { count: 'exact', head: true }).eq('family_id', familyId).in('status', ['todo', 'in_progress']).lt('due_at', iso)),
    count(supabase.from('documents').select('id', { count: 'exact', head: true }).eq('family_id', familyId).not('expires_at', 'is', null).gte('expires_at', iso).lte('expires_at', in30)),
    count(supabase.from('maintenance_tasks').select('id', { count: 'exact', head: true }).eq('family_id', familyId).lt('due_at', iso)),
    count(supabase.from('vacations').select('id', { count: 'exact', head: true }).eq('family_id', familyId).gte('start_date', todayKey)),
    count(supabase.from('approval_requests').select('id', { count: 'exact', head: true }).eq('family_id', familyId).eq('status', 'pending')),
    count(supabase.from('family_photos').select('id', { count: 'exact', head: true }).eq('family_id', familyId).gte('created_at', new Date(now.getTime() - 14 * 86_400_000).toISOString())),
  ]);

  const readError = weekEvents.error ?? mealPlans.error ?? members.error ?? activityRows.error
    ?? openGrocery.error ?? billsDueSoon.error ?? subscriptions.error ?? overdueChores.error
    ?? expiringDocs.error ?? maintenanceDue.error ?? upcomingTrips.error ?? pendingApprovals.error ?? newMemories.error;
  if (readError) {
    console.error('[dashboard-agents] context read failed', readError);
    return <ReadFailure />;
  }

  // Knowledge graph → relationship-level reasoning for the Chief of Staff, via the
  // ONE shared reasoning engine (R1 context + R2 insights) — the same one Calm folds
  // in. Best-effort: a missing graph yields no insights, never an error.
  let reasoning;
  try {
    reasoning = await loadFamilyContext(supabase, familyId, tz, now);
  } catch (error) {
    console.error('[dashboard-agents] reasoning context read failed', error);
    return <ReadFailure />;
  }
  const graphItems: AgentItem[] = reasoning
    ? reasoningInsights(reasoning).map((i) => ({ title: i.title, detail: i.detail, href: i.href, severity: i.severity }))
    : [];

  const events = weekEvents.data ?? [];
  // `todayKey` is the FAMILY's day (line 52, via dayKeyInTz). `.slice(0, 10)` on
  // an ISO timestamp is GREENWICH's. Comparing them is the defect this file's own
  // comment four lines above warns about, written on the other side of the same
  // expression: a 21:00 Saturday event in Los Angeles keys to Sunday and drops out
  // of "today", while a 17:00 Friday one keys to Saturday and appears in it.
  const eventsToday = events.filter((e) => dayKeyInZone(Date.parse(e.starts_at), tz) === todayKey).length;
  const unassignedEvents = events.filter((e) => !e.assignee_id).length;
  const upcomingAppointments = events.filter((e) => e.category === 'appointment').length;

  // Overlapping timed events (same window) → conflicts.
  const timed = events.filter((e) => !e.all_day);
  let conflicts = 0;
  for (let i = 0; i < timed.length; i++) {
    const aS = new Date(timed[i].starts_at).getTime();
    const aE = timed[i].ends_at ? new Date(timed[i].ends_at!).getTime() : aS + HOUR;
    for (let j = i + 1; j < timed.length; j++) {
      const bS = new Date(timed[j].starts_at).getTime();
      if (bS >= aE) break;
      const bE = timed[j].ends_at ? new Date(timed[j].ends_at!).getTime() : bS + HOUR;
      if (bS < aE && aS < bE) conflicts++;
    }
  }

  const plannedDinners = new Set((mealPlans.data ?? []).filter((m) => m.meal_type === 'dinner').map((m) => m.plan_date));
  const unplannedDinners = Array.from({ length: 7 }, (_, i) => addDaysToDayKey(todayKey, i))
    .filter((d) => !plannedDinners.has(d)).length;

  const birthdaysSoon = (members.data ?? []).filter((m) => {
    if (!m.birthday) return false;
    // Counted from the family's day (`todayKey`), not the host's.
    const days = birthdayCountdown(m.birthday, todayKey)?.days;
    return days !== undefined && days >= 0 && days <= 14;
  }).length;

  const context: AgentContext = {
    eventsToday, conflicts, unassignedEvents, unplannedDinners, openGrocery: openGrocery.value,
    billsDueSoon: billsDueSoon.value, subscriptions: subscriptions.value, overdueChores: overdueChores.value,
    expiringDocs: expiringDocs.value, maintenanceDue: maintenanceDue.value,
    homeworkDue: 0, medsDue: 0, upcomingAppointments, upcomingTrips: upcomingTrips.value, birthdaysSoon,
    newMemories: newMemories.value, unreadMessages: 0, pendingApprovals: pendingApprovals.value,
  };

  const briefings = runAllAgents(context, graphItems);
  return (
    <>
      <div className="mx-auto flex w-full max-w-5xl justify-end px-4 pt-2">
        <BotCatalogLink href="/dashboard/agents" t={await getTranslations()} />
      </div>
      <AgentsModule briefings={briefings} activity={(activityRows.data ?? []) as Tables<'agent_activity'>[]} />
    </>
  );
}
