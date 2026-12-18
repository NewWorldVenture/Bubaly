// Server reads for the Family OS dashboard (spec §7).
//
// Every section is read on the family's own RLS client, so a member sees what
// their role already lets them see and nothing more. Each read is settled on
// its own: one unreachable table shows that one section as "could not load",
// never as empty, and never takes the other sections with it.
import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/database.types';
import type { UserContext } from '@/lib/supabase/auth';
import { settle, settleAll } from '@/lib/supabase/settle';
import { isMissingRelationError } from '@/lib/supabase/errors';
import { dayKeyInTz, scopeFromUserContext, zonedDayBoundsMs } from '@/lib/services/scope';
import { searchEvents, findConflicts, type CalendarEvent } from '@/lib/services/calendar';
import { listPending } from '@/lib/services/approvals';
import { loadAISettings } from '@/lib/services/ai-settings';
import { listTools } from '@/lib/ai/tools/registry';
import type { AISettings } from '@/lib/ai/family-settings';
import type { ApprovalCardData } from '@/lib/approvals/card-data';
import { SPECIALIST_AGENTS } from './agents';
import type { BotIdentityRow } from './tree';
import {
  familyIdentity, mergeCommunications,
  type CommunicationItem, type DashboardMember, type IdentityStatus,
} from './dashboard';

type DB = SupabaseClient<Database>;

/** A section's data, or why it is missing. `null` data with an error is "could not load", never "none". */
/** The reader's catalogue, so what this reads is labelled in their language. */
export type Translate = (key: string, params?: Record<string, string | number>) => string;

export type Section<T> = { data: T; error: null } | { data: null; error: string };

const ok = <T,>(data: T): Section<T> => ({ data, error: null });
const failed = <T,>(message: string): Section<T> => ({ data: null, error: message });

export type OpenTodo = { id: string; title: string; assigned_to_id: string | null; due_date: string | null; priority: string | null };
export type UpcomingReminder = { id: string; title: string; remind_at: string; member_id: string | null };
export type ActivityRow = { id: string; agent: string; title: string; detail: string | null; href: string | null; status: string | null; severity: string | null; member_id: string | null; created_at: string };
export type AgentTools = Record<string, number>;

export type FamilyOsSnapshot = {
  familyName: string;
  timezone: string;
  todayKey: string;
  windowEndIso: string;
  members: Section<DashboardMember[]>;
  settings: Section<AISettings>;
  events: Section<CalendarEvent[]>;
  conflicts: Section<Array<{ assigneeId: string; eventIds: string[]; startsAt: string }>>;
  todos: Section<{ items: OpenTodo[]; total: number }>;
  reminders: Section<UpcomingReminder[]>;
  approvals: Section<ApprovalCardData[]>;
  activity: Section<ActivityRow[]>;
  communications: Section<CommunicationItem[]>;
  identity: Section<IdentityStatus>;
  botIdentities: Section<BotIdentityRow[]>;
  agentTools: AgentTools;
};

const WINDOW_DAYS = 7;

/** How many of Bubaly's actions each specialist agent can actually take today, from the live tool registry. */
export function agentToolCounts(): AgentTools {
  return Object.fromEntries(
    SPECIALIST_AGENTS.map((agent) => [agent.key, listTools({ domains: agent.domains }).length]),
  );
}

async function readMembers(db: DB, familyId: string): Promise<Section<DashboardMember[]>> {
  const res = await settle(db.from('family_members')
    .select('id, display_name, role, color, avatar_url, user_id')
    .eq('family_id', familyId).eq('is_active', true)
    .order('created_at', { ascending: true }));
  if (res.error) return failed('familyOsLoad.couldNotLoadMembers');
  return ok((res.data ?? []) as DashboardMember[]);
}

async function readCommunications(db: DB, familyId: string, t: Translate): Promise<Section<CommunicationItem[]>> {
  const [chat, calls, bubalyCalls, inbox] = await settleAll([
    db.from('family_messages').select('id, sender_name, content, kind, created_at')
      .eq('family_id', familyId).is('deleted_at', null).order('created_at', { ascending: false }).limit(10),
    db.from('call_logs').select('id, caller_name, caller_number, direction, status, ai_summary, received_at')
      .eq('family_id', familyId).order('received_at', { ascending: false }).limit(10),
    db.from('concierge_calls').select('id, callee_name, goal, status, outcome, created_at')
      .eq('family_id', familyId).order('created_at', { ascending: false }).limit(10),
    db.from('family_inbox_messages').select('id, channel, direction, from_addr, subject, ai_summary, occurred_at')
      .eq('family_id', familyId).order('occurred_at', { ascending: false }).limit(10),
  ]);
  // The family chat and call log are the core of this section. The inbox is
  // optional: 0214 (Bubaly's own email and number) is not applied everywhere,
  // and a table that is not there yet is "no inbox yet", not a failure.
  if (chat.error && calls.error) return failed('familyOsLoad.couldNotLoadCommunications');
  const items: CommunicationItem[] = [];
  for (const m of chat.data ?? []) {
    items.push({ id: `chat:${m.id}`, kind: 'family_chat', title: m.sender_name ?? t('familyOsLoad.familyMember'), detail: m.kind === 'text' || !m.kind ? m.content : t('familyOsLoad.sentAnAttachment', { kind: m.kind }), at: m.created_at, href: '/dashboard/messages' });
  }
  for (const c of calls.data ?? []) {
    items.push({ id: `call:${c.id}`, kind: 'call', title: t(c.direction === 'outbound' ? 'familyOsLoad.callTo' : 'familyOsLoad.callFrom', { name: c.caller_name ?? c.caller_number ?? t('familyOsLoad.unknownCaller') }), detail: c.ai_summary ?? c.status, at: c.received_at, href: '/dashboard/front-desk' });
  }
  for (const c of bubalyCalls.data ?? []) {
    items.push({ id: `concierge:${c.id}`, kind: 'bubaly_call', title: t('familyOsLoad.bubalyCallTo', { name: c.callee_name ?? t('familyOsLoad.aBusiness') }), detail: c.outcome ?? `${c.goal} (${c.status})`, at: c.created_at, href: '/dashboard/concierge-calls' });
  }
  if (inbox.error && !isMissingRelationError(inbox.error)) {
    console.error('[family-os] inbox read failed', inbox.error);
  }
  {
    for (const m of inbox.error ? [] : inbox.data ?? []) {
      const kind = m.channel === 'sms' ? 'inbox_sms' : m.channel === 'voice' ? 'inbox_voice' : 'inbox_email';
      items.push({ id: `inbox:${m.id}`, kind, title: m.subject ?? m.from_addr ?? t('familyOsLoad.messageToTheFamily'), detail: m.ai_summary, at: m.occurred_at, href: '/dashboard/contact-center' });
    }
  }
  return ok(mergeCommunications(items));
}

async function readIdentity(db: DB, familyId: string): Promise<Section<IdentityStatus>> {
  const res = await settle(db.from('family_contact_channels')
    .select('email_local, phone_number, provisioning_status').eq('family_id', familyId).maybeSingle());
  if (res.error && !isMissingRelationError(res.error)) return failed('familyOsLoad.couldNotLoadAddress');
  return ok(familyIdentity(res.error ? null : res.data));
}

/**
 * Each member bot's own email and number (member_bot_identities). The table is
 * not applied everywhere yet; a table that is not there means no bot has an
 * address yet, which the tree shows as "not set up", never as a failure.
 */
async function readBotIdentities(db: DB, familyId: string): Promise<Section<BotIdentityRow[]>> {
  // Not in the generated types until its migration is applied, so this one read is untyped.
  const res = await settle((db as unknown as SupabaseClient).from('member_bot_identities')
    .select('member_id, kind, address, status')
    .eq('family_id', familyId)
    .in('status', ['demo', 'requested', 'provisioning', 'active']));
  if (res.error) {
    if (isMissingRelationError(res.error)) return ok([]);
    return failed('familyOsLoad.couldNotLoadBotAddresses');
  }
  return ok((res.data ?? []) as BotIdentityRow[]);
}

export async function loadFamilyOs(ctx: UserContext, db: DB, t: Translate, now: Date = new Date()): Promise<FamilyOsSnapshot> {
  const familyId = ctx.active.familyId;
  const tz = ctx.active.family.timezone || 'UTC';
  const scope = scopeFromUserContext(ctx, db);
  const todayKey = dayKeyInTz(now, tz);
  const start = new Date(zonedDayBoundsMs(todayKey, tz).start).toISOString();
  const end = new Date(zonedDayBoundsMs(todayKey, tz).start + WINDOW_DAYS * 86_400_000 - 1).toISOString();

  const [members, settings, events, conflicts, todos, reminders, approvals, activity, communications, identity, botIdentities] = await Promise.all([
    readMembers(db, familyId),
    loadAISettings(scope).then((r) => (r.ok ? ok(r.data) : failed<AISettings>('familyOsLoad.couldNotLoadSettings'))),
    searchEvents(scope, { from: start, to: end, limit: 100 }).then((r) => (r.ok ? ok(r.data) : failed<CalendarEvent[]>('familyOsLoad.couldNotLoadCalendar'))),
    findConflicts(scope, { from: start, to: end }).then((r) => (r.ok
      ? ok(r.data.conflicts.map((c) => ({ assigneeId: c.assigneeId, eventIds: c.eventIds, startsAt: c.startsAt })))
      : failed<Array<{ assigneeId: string; eventIds: string[]; startsAt: string }>>('familyOsLoad.couldNotCheckClashes'))),
    settle(db.from('todo_items').select('id, title, assigned_to_id, due_date, priority', { count: 'exact' })
      .eq('family_id', familyId).eq('is_done', false)
      .order('due_date', { ascending: true, nullsFirst: false }).limit(8))
      .then((r) => (r.error ? failed<{ items: OpenTodo[]; total: number }>('familyOsLoad.couldNotLoadToDos')
        : ok({ items: (r.data ?? []) as OpenTodo[], total: r.count ?? (r.data ?? []).length }))),
    settle(db.from('reminders').select('id, title, remind_at, member_id')
      .eq('family_id', familyId).eq('is_done', false).gte('remind_at', now.toISOString())
      .order('remind_at', { ascending: true }).limit(6))
      .then((r) => (r.error ? failed<UpcomingReminder[]>('familyOsLoad.couldNotLoadReminders') : ok((r.data ?? []) as UpcomingReminder[]))),
    listPending(scope).then((r) => (r.ok ? ok(r.data) : failed<ApprovalCardData[]>('familyOsLoad.couldNotLoadApprovals'))),
    settle(db.from('agent_activity').select('id, agent, title, detail, href, status, severity, member_id, created_at')
      .eq('family_id', familyId).order('created_at', { ascending: false }).limit(15))
      .then((r) => (r.error ? failed<ActivityRow[]>('familyOsLoad.couldNotLoadActivity') : ok((r.data ?? []) as ActivityRow[]))),
    readCommunications(db, familyId, t),
    readIdentity(db, familyId),
    readBotIdentities(db, familyId),
  ]);

  return {
    familyName: ctx.active.family.name,
    timezone: tz,
    todayKey,
    windowEndIso: end,
    members, settings, events, conflicts, todos, reminders, approvals, activity, communications, identity, botIdentities,
    agentTools: agentToolCounts(),
  };
}
