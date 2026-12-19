// The Family OS dashboard's sections (spec §7). Server components: each one
// takes the snapshot `lib/family-os/load.ts` read and draws only what is in it.
//
// The honesty rules this file keeps:
//  - A section whose read failed says so. It never draws as empty.
//  - An address or number shows as live only when the provider confirmed it.
//  - A bot's state is read from the settings the tool gate enforces, so
//    "Paused" on this page is the same fact the gate acts on.
import Link from 'next/link';
import {
  AlertTriangle, Bot, CalendarDays, CheckCircle2, ClipboardList, Inbox, Mail, MessageSquare,
  Phone, PhoneCall, ShieldCheck, Sparkles, UserRound,
} from 'lucide-react';
import { Card, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Avatar } from '@/components/ui/avatar';
import { cn } from '@/lib/utils/cn';
import { SPECIALIST_AGENTS, agentState, agentNameKey, agentPurposeKey, AGENT_STATE_LABEL, type AgentState } from '@/lib/family-os/agents';
import { groupByDay, memberBotEligibility, memberColor, type CommunicationItem, type DashboardMember } from '@/lib/family-os/dashboard';
import type { FamilyOsSnapshot, Section } from '@/lib/family-os/load';
import { botChannels, buildFamilyTree, type BotChannel, type ChannelState, type MemberBotState } from '@/lib/family-os/tree';

export type Fmt = {
  fmtDate: (value: string | Date | null | undefined, pattern?: string) => string;
  fmtTime: (value: string | Date | null | undefined) => string;
  fmtTimeAgo: (value: string | Date | null | undefined) => string;
  dayKeyOf: (iso: string) => string;
  /** A role in the reader's language (lib/constants/roles roleLabel). */
  roleName: (role: string) => string;
  /** The reader's catalogue (lib/i18n/messages), for every word these sections show. */
  t: (key: string, params?: Record<string, string | number>) => string;
};

const linkCls = 'focus-ring text-sm font-medium text-brand-text hover:underline';

function SectionError({ message, tr }: { message: string; tr: Fmt['t'] }) {
  return (
    <p role="alert" className="flex items-center gap-2 rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">
      <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden /> {tr(message)} {tr('familyOsSections.refreshToTryAgain')}
    </p>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="text-sm text-muted">{children}</p>;
}

function SectionCard({ title, icon: Icon, href, hrefLabel, children, className }: {
  title: string; icon: React.ComponentType<{ className?: string }>; href?: string; hrefLabel?: string; children: React.ReactNode; className?: string;
}) {
  return (
    <Card className={cn('space-y-3', className)}>
      <CardHeader className="mb-0 sm:mb-0">
        <CardTitle className="flex items-center gap-2"><Icon className="h-4 w-4 text-brand-text" aria-hidden />{title}</CardTitle>
        {href && <Link href={href} className={linkCls}>{hrefLabel}</Link>}
      </CardHeader>
      {children}
    </Card>
  );
}

// The section's shape is spelled out (it is Section<T>) so the i18n scanner
// doesn't read the text between two generics as copy.
function withSection<T>(tr: Fmt['t'], section: { data: T; error: null } | { data: null; error: string }, render: (data: T) => React.ReactNode) {
  return section.error !== null ? <SectionError message={section.error} tr={tr} /> : render(section.data);
}

const STATE_TONE: Record<AgentState, 'success' | 'warning' | 'neutral' | 'danger'> = {
  active: 'success', limited: 'warning', paused: 'warning', off: 'danger',
};

export function memberNameMap(members: Section<DashboardMember[]>): Map<string, DashboardMember> {
  return new Map((members.data ?? []).map((m) => [m.id, m]));
}

// ─── Home ───────────────────────────────────────────────────────────────────

function Tile({ label, value, href, tone }: { label: string; value: number | null; href: string; tone?: 'warning' }) {
  return (
    <Link href={href} className="focus-ring glass-card block p-4 transition hover:border-brand/40">
      <p className="text-xs font-medium uppercase tracking-wide text-muted">{label}</p>
      <p className={cn('mt-1 text-2xl font-bold tabular-nums', tone === 'warning' && value ? 'text-warning' : 'text-fg')}>
        {value === null ? '—' : value}
      </p>
    </Link>
  );
}

export function HomeSection({ snap, fmt }: { snap: FamilyOsSnapshot; fmt: Fmt }) {
  const tr = fmt.t;
  const names = memberNameMap(snap.members);
  const todays = (snap.events.data ?? []).filter((e) => fmt.dayKeyOf(e.starts_at) === snap.todayKey);
  const approvals = snap.approvals.data;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile label={tr('familyOsSections.onToday')} value={snap.events.error ? null : todays.length} href="/dashboard/family-os?tab=calendar" />
        <Tile label={tr('familyOsSections.waitingOnYou')} value={approvals ? approvals.length : null} href="/dashboard/needs-you" tone="warning" />
        <Tile label={tr('familyOsSections.openToDos')} value={snap.todos.data ? snap.todos.data.total : null} href="/dashboard/todos" />
        <Tile label={tr('familyOsSections.clashesThisWeek')} value={snap.conflicts.data ? snap.conflicts.data.length : null} href="/dashboard/family-os?tab=calendar" tone="warning" />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <SectionCard title={tr('familyOsSections.todaySSchedule')} icon={CalendarDays} href="/dashboard/calendar" hrefLabel={tr('familyOsSections.calendar')}>
          {withSection(tr, snap.events, () => todays.length === 0 ? <Empty>{tr('familyOsSections.nothingOnTheFamilyCalendar')}</Empty> : (
            <ul className="space-y-2">
              {todays.map((e) => <EventRow key={`${e.id}:${e.starts_at}`} event={e} member={e.assignee_id ? names.get(e.assignee_id) : undefined} fmt={fmt} />)}
            </ul>
          ))}
        </SectionCard>

        <SectionCard title={tr('familyOsSections.pendingApprovals')} icon={ShieldCheck} href="/dashboard/needs-you" hrefLabel={tr('familyOsSections.reviewAll')}>
          {withSection(tr, snap.approvals, (list) => list.length === 0 ? <Empty>{tr('familyOsSections.nothingIsWaitingForA')}</Empty> : (
            <ul className="space-y-2">
              {list.slice(0, 5).map((a) => (
                <li key={a.id} className="rounded-lg border border-border px-3 py-2">
                  <p className="text-sm font-medium">{a.title}</p>
                  <p className="text-xs text-muted">{a.agent ?? 'Bubaly'} · {tr('familyOsSections.askedAgo', { when: fmt.fmtTimeAgo(a.requestedAt) })}{a.expiresAt ? ` · ${tr('familyOsSections.expiresOn', { date: fmt.fmtDate(a.expiresAt, 'MMM d') })}` : ''}</p>
                </li>
              ))}
            </ul>
          ))}
        </SectionCard>

        <SectionCard title={tr('familyOsSections.reminders')} icon={Sparkles} href="/dashboard/reminders" hrefLabel={tr('familyOsSections.allReminders')}>
          {withSection(tr, snap.reminders, (list) => list.length === 0 ? <Empty>{tr('familyOsSections.noRemindersComingUp')}</Empty> : (
            <ul className="space-y-1.5">
              {list.map((r) => (
                <li key={r.id} className="flex items-baseline justify-between gap-3 text-sm">
                  <span className="min-w-0 truncate">{r.title}</span>
                  <span className="shrink-0 text-xs text-muted">{fmt.fmtDate(r.remind_at, 'EEE, MMM d')} {fmt.fmtTime(r.remind_at)}</span>
                </li>
              ))}
            </ul>
          ))}
        </SectionCard>

        <SectionCard title={tr('familyOsSections.openTasks')} icon={ClipboardList} href="/dashboard/todos" hrefLabel={tr('familyOsSections.allToDos')}>
          {withSection(tr, snap.todos, ({ items, total }) => items.length === 0 ? <Empty>{tr('familyOsSections.noOpenToDos')}</Empty> : (
            <>
              <ul className="space-y-1.5">
                {items.map((t) => (
                  <li key={t.id} className="flex items-baseline justify-between gap-3 text-sm">
                    <span className="min-w-0 truncate">{t.title}</span>
                    <span className="shrink-0 text-xs text-muted">
                      {t.assigned_to_id ? names.get(t.assigned_to_id)?.display_name ?? '' : tr('familyOsSections.anyone')}
                      {t.due_date ? ` · ${tr('familyOsSections.dueOn', { date: fmt.fmtDate(`${t.due_date}T12:00:00Z`, 'MMM d') })}` : ''}
                    </span>
                  </li>
                ))}
              </ul>
              {total > items.length && <p className="text-xs text-muted">{tr('familyOsSections.moreOnTheToDoList', { count: total - items.length })}</p>}
            </>
          ))}
        </SectionCard>

        <SectionCard title={tr('familyOsSections.recentCommunications')} icon={MessageSquare} href="/dashboard/family-os?tab=communications" hrefLabel={tr('familyOsSections.all')}>
          {withSection(tr, snap.communications, (list) => list.length === 0 ? <Empty>{tr('familyOsSections.noMessagesOrCallsYet')}</Empty> : (
            <CommunicationList items={list.slice(0, 5)} fmt={fmt} />
          ))}
        </SectionCard>

        <SectionCard title={tr('familyOsSections.familyStatus')} icon={UserRound} href="/dashboard/family-os?tab=members" hrefLabel={tr('familyOsSections.members')}>
          {withSection(tr, snap.members, (members) => members.length === 0 ? <Empty>{tr('familyOsSections.noActiveMembers')}</Empty> : (
            <ul className="space-y-2">
              {members.map((m) => {
                const mine = todays.filter((e) => e.assignee_id === m.id).length;
                const todos = (snap.todos.data?.items ?? []).filter((t) => t.assigned_to_id === m.id).length;
                return (
                  <li key={m.id} className="flex items-center gap-3">
                    <Avatar name={m.display_name} color={memberColor(m)} src={m.avatar_url} size={28} />
                    <span className="min-w-0 flex-1 truncate text-sm font-medium">{m.display_name}</span>
                    <span className="text-xs text-muted">{tr('familyOsSections.countToday', { count: mine })}{snap.todos.data ? ` · ${tr('familyOsSections.toDosShown', { count: todos })}` : ''}</span>
                  </li>
                );
              })}
            </ul>
          ))}
        </SectionCard>
      </div>
    </div>
  );
}

type EventLike = { title: string; starts_at: string; all_day: boolean | null; location?: string | null };

function EventRow({ event, member, fmt, children }: { event: EventLike; member?: DashboardMember; fmt: Fmt; children?: React.ReactNode }) {
  const tr = fmt.t;
  return (
    <li className="flex items-start gap-3">
      <span aria-hidden className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: member ? memberColor(member) : 'rgb(var(--muted))' }} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{event.title}</p>
        <p className="text-xs text-muted">
          {event.all_day ? tr('familyOsSections.allDay') : fmt.fmtTime(event.starts_at)}
          {' · '}{member ? member.display_name : tr('familyOsSections.wholeFamily')}
          {event.location ? ` · ${event.location}` : ''}
        </p>
      </div>
      {children}
    </li>
  );
}

function CommunicationList({ items, fmt }: { items: CommunicationItem[]; fmt: Fmt }) {
  const ICON: Record<CommunicationItem['kind'], React.ComponentType<{ className?: string }>> = {
    family_chat: MessageSquare, call: Phone, bubaly_call: PhoneCall, inbox_email: Mail, inbox_sms: MessageSquare, inbox_voice: Phone,
  };
  return (
    <ul className="space-y-2">
      {items.map((item) => {
        const Icon = ICON[item.kind];
        return (
          <li key={item.id}>
            <Link href={item.href} className="focus-ring flex items-start gap-3 rounded-lg px-1 py-1 hover:bg-elevated">
              <Icon className="mt-0.5 h-4 w-4 shrink-0 text-muted" aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{item.title}</span>
                {item.detail && <span className="block truncate text-xs text-muted">{item.detail}</span>}
              </span>
              <span className="shrink-0 text-xs text-muted">{fmt.fmtTimeAgo(item.at)}</span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

// ─── Family members ─────────────────────────────────────────────────────────

const BOT_ELIGIBILITY_TEXT = {
  eligible: 'familyOsSections.personalBotReadyToSet',
  needs_login: 'familyOsSections.personalBotNeedsTheirOwn',
  held_for_child: 'familyOsSections.personalBotAParentSets',
  not_offered: 'familyOsSections.personalBotNotOfferedFor',
} as const;

/** A bot's address in one line, with whether it is a sample or still being set up. */
function channelText(channel: BotChannel, tr: Fmt['t']): string {
  if (!channel) return tr('familyOsSections.notSetUpYet');
  if (channel.state === 'sample') return `${channel.address} (${tr('familyTree.sampleReachesNobody')})`;
  if (channel.state === 'being_set_up') return `${channel.address} (${tr('familyTree.beingSetUp')})`;
  return channel.address;
}

export function MembersSection({ snap, fmt, canManage }: { snap: FamilyOsSnapshot; fmt: Fmt; canManage: boolean }) {
  const tr = fmt.t;
  return withSection(tr, snap.members, (members) => members.length === 0 ? <Empty>{tr('familyOsSections.noActiveMembers')}</Empty> : (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
      {members.map((m) => {
        const weekEvents = (snap.events.data ?? []).filter((e) => e.assignee_id === m.id);
        const todos = (snap.todos.data?.items ?? []).filter((t) => t.assigned_to_id === m.id);
        const next = weekEvents[0];
        const channels = botChannels(snap.botIdentities.data ?? [], m.id);
        return (
          <Card key={m.id} className="space-y-3" data-testid="family-os-member">
            <div className="flex items-center gap-3">
              <Avatar name={m.display_name} color={memberColor(m)} src={m.avatar_url} size={44} />
              <div className="min-w-0">
                <p className="truncate font-semibold">{m.display_name}</p>
                <p className="text-xs text-muted">{fmt.roleName(m.role)}</p>
              </div>
            </div>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-sm">
              <dt className="text-muted"><Bot className="inline h-3.5 w-3.5" aria-hidden />{' '}{tr('familyOsSections.bot')}</dt>
              <dd>{tr(BOT_ELIGIBILITY_TEXT[memberBotEligibility(m)])}</dd>
              <dt className="text-muted"><Mail className="inline h-3.5 w-3.5" aria-hidden />{' '}{tr('familyOsSections.email')}</dt>
              <dd className={channels.email ? 'min-w-0 truncate' : 'text-muted'}>{channelText(channels.email, tr)}</dd>
              <dt className="text-muted"><Phone className="inline h-3.5 w-3.5" aria-hidden />{' '}{tr('familyOsSections.phone')}</dt>
              <dd className={channels.phone ? 'min-w-0 truncate' : 'text-muted'}>{channelText(channels.phone, tr)}</dd>
              <dt className="text-muted"><CalendarDays className="inline h-3.5 w-3.5" aria-hidden />{' '}{tr('familyOsSections.calendar')}</dt>
              <dd>{snap.events.error ? '—' : tr('familyOsSections.countThisWeek', { count: weekEvents.length })}{next ? ` · ${tr('familyOsSections.nextOn', { when: `${fmt.fmtDate(next.starts_at, 'EEE')} ${next.all_day ? '' : fmt.fmtTime(next.starts_at)}`.trim() })}` : ''}</dd>
              <dt className="text-muted"><ClipboardList className="inline h-3.5 w-3.5" aria-hidden />{' '}{tr('familyOsSections.tasks')}</dt>
              <dd>{snap.todos.error ? '—' : tr('familyOsSections.openShown', { count: todos.length })}</dd>
            </dl>
            <div className="flex flex-wrap gap-x-4 gap-y-1 border-t border-border pt-2">
              <Link className={linkCls} href={`/dashboard/calendar?member=${m.id}`}>{tr('familyOsSections.calendar')}</Link>
              <Link className={linkCls} href="/dashboard/messages">{tr('familyOsSections.messages')}</Link>
              <Link className={linkCls} href="/dashboard/knowledge">{tr('familyOsSections.preferences')}</Link>
              {canManage && <Link className={linkCls} href="/dashboard/trust">{tr('familyOsSections.permissions')}</Link>}
            </div>
          </Card>
        );
      })}
    </div>
  ));
}

// ─── AI Bot Center ──────────────────────────────────────────────────────────

export function BotsSection({ snap, fmt, canManage }: { snap: FamilyOsSnapshot; fmt: Fmt; canManage: boolean }) {
  const tr = fmt.t;
  const names = memberNameMap(snap.members);
  const settings = snap.settings.data;
  const identity = snap.identity.data;
  const approvals = snap.approvals.data ?? [];
  const activity = snap.activity.data ?? [];
  const done = activity.filter((a) => a.status === 'resolved' || a.status === 'done' || a.status === 'completed');
  return (
    <div className="space-y-4">
      <Card className="space-y-3" data-testid="family-os-chief-of-staff">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="grid h-11 w-11 place-items-center rounded-full bg-brand/15 text-brand-text"><Sparkles className="h-5 w-5" aria-hidden /></span>
            <div>
              <p className="font-semibold">Bubaly</p>
              <p className="text-xs text-muted">{tr('familyOsSections.chiefOfStaffFor', { family: snap.familyName })}</p>
            </div>
          </div>
          {withSection(tr, snap.settings, (s) => (
            <Badge tone={s.enabled ? 'success' : 'danger'}>{s.enabled ? tr('familyOsSections.on') : tr('familyOsSections.offTakesNoAction')}</Badge>
          ))}
        </div>
        <dl className="grid grid-cols-1 gap-x-6 gap-y-1.5 text-sm sm:grid-cols-3">
          <div><dt className="text-xs text-muted">{tr('familyOsSections.familyEmail')}</dt><dd>{identity?.email.live ? identity.email.address : tr('familyOsSections.notSetUpYet')}</dd></div>
          <div><dt className="text-xs text-muted">{tr('familyOsSections.familyPhone')}</dt><dd>{identity?.phone.live ? identity.phone.number : tr('familyOsSections.notSetUpYet')}</dd></div>
          <div><dt className="text-xs text-muted">{tr('familyOsSections.defaultAutonomy')}</dt><dd>{settings ? tr(AUTONOMY_LABEL[settings.behavior]) : '—'}</dd></div>
        </dl>
        {canManage && <Link href="/dashboard/family-os/controls" className={linkCls}>{tr('familyOsSections.pauseBotsPermissionsAndMemory')}</Link>}
      </Card>

      <SectionCard title={tr('familyOsSections.personalBots')} icon={UserRound}>
        {withSection(tr, snap.members, (members) => (
          <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {members.map((m) => (
              <li key={m.id} className="flex items-center gap-3 rounded-lg border border-border px-3 py-2">
                <Avatar name={m.display_name} color={memberColor(m)} src={m.avatar_url} size={28} />
                <span className="min-w-0 flex-1 truncate text-sm font-medium">{tr('familyOsSections.memberBot', { name: m.display_name })}</span>
                <span className="text-xs text-muted">{tr(BOT_SHORT_TEXT[memberBotEligibility(m)])}</span>
              </li>
            ))}
          </ul>
        ))}
      </SectionCard>

      <SectionCard title={tr('familyOsSections.specialistAgents')} icon={Bot} href={canManage ? '/dashboard/family-os/controls' : undefined} hrefLabel={tr('familyOsSections.manage')}>
        <ul className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {SPECIALIST_AGENTS.map((agent) => {
            const state = settings ? agentState(settings, agent) : null;
            const tools = snap.agentTools[agent.key] ?? 0;
            return (
              <li key={agent.key} className="rounded-lg border border-border p-3" data-testid={`family-os-agent-${agent.key}`}>
                <div className="flex items-center justify-between gap-2">
                  <Link href={agent.href} className="focus-ring font-medium hover:underline">{tr(agentNameKey(agent))}</Link>
                  {state && <Badge tone={STATE_TONE[state]}>{tr(AGENT_STATE_LABEL[state])}</Badge>}
                </div>
                <p className="mt-1 text-xs text-muted">{tr(agentPurposeKey(agent))}</p>
                <p className="mt-1.5 text-xs">{tools > 0 ? tr('familyOsSections.actionsBubalyCanTake', { count: tools }) : tr('familyOsSections.noActionsConnectedYet')}</p>
              </li>
            );
          })}
        </ul>
      </SectionCard>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <SectionCard title={tr('familyOsSections.pendingApprovals')} icon={ShieldCheck} href="/dashboard/needs-you" hrefLabel={tr('familyOsSections.review')}>
          {withSection(tr, snap.approvals, () => approvals.length === 0 ? <Empty>{tr('familyOsSections.nothingIsWaitingForA')}</Empty> : (
            <ul className="space-y-1.5">{approvals.slice(0, 6).map((a) => <li key={a.id} className="text-sm">{a.title}<span className="text-xs text-muted"> · {a.agent ?? 'Bubaly'}</span></li>)}</ul>
          ))}
        </SectionCard>
        <SectionCard title={tr('familyOsSections.agentActivity')} icon={CheckCircle2} href="/dashboard/activity" hrefLabel={tr('familyOsSections.fullHistory')}>
          {withSection(tr, snap.activity, () => activity.length === 0 ? <Empty>{tr('familyOsSections.noBotActivityRecordedYet')}</Empty> : (
            <>
              <p className="text-xs text-muted">{tr('familyOsSections.doneOfLast', { done: done.length, total: activity.length })}</p>
              <ul className="space-y-1.5">
                {activity.slice(0, 8).map((a) => (
                  <li key={a.id} className="flex items-baseline justify-between gap-3 text-sm">
                    <span className="min-w-0 truncate">{a.title}<span className="text-xs text-muted"> · {a.agent}{a.member_id && names.get(a.member_id) ? ` ${tr('familyOsSections.forMember', { name: names.get(a.member_id)!.display_name })}` : ''}</span></span>
                    <span className="shrink-0 text-xs text-muted">{fmt.fmtTimeAgo(a.created_at)}</span>
                  </li>
                ))}
              </ul>
            </>
          ))}
        </SectionCard>
      </div>
    </div>
  );
}

const BOT_SHORT_TEXT = {
  eligible: 'familyOsSections.readyToSetUp',
  needs_login: 'familyOsSections.needsTheirOwnLoginFirst',
  held_for_child: 'familyOsSections.aParentSetsThisUp',
  not_offered: 'familyOsSections.notOfferedForThisRole',
} as const;

const AUTONOMY_LABEL = { recommend: 'familyOsSections.suggestsOnly', prepare: 'familyOsSections.preparesYouApprove', execute: 'familyOsSections.actsWithinYourRules' } as const;

// ─── Family calendar ────────────────────────────────────────────────────────

export function CalendarSection({ snap, fmt }: { snap: FamilyOsSnapshot; fmt: Fmt }) {
  const tr = fmt.t;
  const names = memberNameMap(snap.members);
  const clashIds = new Set((snap.conflicts.data ?? []).flatMap((c) => c.eventIds));
  return (
    <div className="space-y-4">
      {withSection(tr, snap.members, (members) => (
        <ul className="flex flex-wrap gap-3" aria-label={tr('familyOsSections.whoEachColorIs')}>
          {members.map((m) => (
            <li key={m.id} className="flex items-center gap-1.5 text-xs">
              <span aria-hidden className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: memberColor(m) }} />{m.display_name}
            </li>
          ))}
          <li className="flex items-center gap-1.5 text-xs"><span aria-hidden className="h-2.5 w-2.5 rounded-full bg-muted" />{tr('familyOsSections.wholeFamily')}</li>
        </ul>
      ))}
      {snap.conflicts.error === null && snap.conflicts.data.length > 0 && (
        <p className="flex items-center gap-2 rounded-lg border border-warning/30 bg-warning/10 px-3 py-2 text-sm text-warning">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />
          {tr('familyOsSections.clashesThisWeekCount', { count: snap.conflicts.data.length })}{' '}
          {snap.conflicts.data.map((c) => names.get(c.assigneeId)?.display_name ?? 'someone').join(', ')} double-booked.
        </p>
      )}
      {snap.conflicts.error !== null && <SectionError message={snap.conflicts.error} tr={tr} />}
      <Card className="space-y-4">
        <CardHeader className="mb-0 sm:mb-0">
          <CardTitle>{tr('familyOsSections.next7Days')}</CardTitle>
          <div className="flex gap-4">
            <Link href="/dashboard/calendar" className={linkCls}>{tr('familyOsSections.fullCalendar')}</Link>
            <Link href="/dashboard/assistant" className={linkCls}>{tr('familyOsSections.findATime')}</Link>
          </div>
        </CardHeader>
        {withSection(tr, snap.events, (events) => events.length === 0 ? <Empty>{tr('familyOsSections.nothingOnTheFamilyCalendar2')}</Empty> : (
          <div className="space-y-4">
            {groupByDay(events, fmt.dayKeyOf).map(({ day, events: list }) => (
              <section key={day}>
                <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted">
                  {day === snap.todayKey ? tr('familyOsSections.today') : fmt.fmtDate(`${day}T12:00:00Z`, 'EEEE, MMM d')}
                </h3>
                <ul className="space-y-2">
                  {list.map((e) => (
                    <EventRow key={`${e.id}:${e.starts_at}`} event={e} member={e.assignee_id ? names.get(e.assignee_id) : undefined} fmt={fmt}>
                      {clashIds.has(e.id) && <Badge tone="warning">{tr('familyOsSections.clash')}</Badge>}
                    </EventRow>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        ))}
      </Card>
    </div>
  );
}

// ─── Communications ─────────────────────────────────────────────────────────

export function CommunicationsSection({ snap, fmt }: { snap: FamilyOsSnapshot; fmt: Fmt }) {
  const tr = fmt.t;
  return (
    <div className="space-y-4">
      <Card className="space-y-2">
        <CardTitle className="flex items-center gap-2"><Inbox className="h-4 w-4 text-brand-text" aria-hidden />{tr('familyOsSections.familyInbox')}</CardTitle>
        {withSection(tr, snap.identity, (id) => (
          <p className="text-sm text-muted">
            {id.email.live || id.phone.live
              ? tr('familyOsSections.bubalyAnswersFor', { addresses: [id.email.live ? id.email.address : null, id.phone.live ? id.phone.number : null].filter(Boolean).join(' · ') })
              : tr('familyOsSections.familyAddressNotSetUp')}
          </p>
        ))}
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          <Link href="/dashboard/messages" className={linkCls}>{tr('familyOsSections.familyChat')}</Link>
          <Link href="/dashboard/contact-center" className={linkCls}>{tr('familyOsSections.familyInbox')}</Link>
          <Link href="/dashboard/front-desk" className={linkCls}>{tr('familyOsSections.callHistory')}</Link>
          <Link href="/dashboard/concierge-calls" className={linkCls}>{tr('familyOsSections.callsBubalyMade')}</Link>
        </div>
      </Card>
      <SectionCard title={tr('familyOsSections.communicationActivity')} icon={MessageSquare}>
        {withSection(tr, snap.communications, (list) => list.length === 0 ? <Empty>{tr('familyOsSections.noMessagesOrCallsYet')}</Empty> : <CommunicationList items={list} fmt={fmt} />)}
      </SectionCard>
    </div>
  );
}

// ─── Family tree ────────────────────────────────────────────────────────────
//
// The family's design, drawn from its own rows: parents talk to the Chief of
// Staff, outside people reach the Chief of Staff by phone or email, the Chief of
// Staff sends work down to each member's bot, and each bot reports back up.
// Members talk to each other directly. Bots never message each other.

const TREE_STATE_LABEL: Record<MemberBotState, string> = {
  on: 'familyTree.stateOn',
  partly_paused: 'familyTree.statePartlyPaused',
  paused: 'familyTree.statePaused',
  off: 'familyTree.stateOff',
  unknown: 'familyTree.stateUnknown',
  parent_sets_up: 'familyTree.stateParentSetsUp',
  needs_login: 'familyTree.stateNeedsLogin',
  not_offered: 'familyTree.stateNotOffered',
};

const TREE_STATE_TONE: Record<MemberBotState, 'success' | 'warning' | 'danger' | 'neutral'> = {
  on: 'success', partly_paused: 'warning', paused: 'warning', off: 'danger',
  unknown: 'neutral', parent_sets_up: 'neutral', needs_login: 'neutral', not_offered: 'neutral',
};

const CHANNEL_NOTE: Record<ChannelState, string | null> = {
  live: null,
  sample: 'familyTree.sampleReachesNobody',
  being_set_up: 'familyTree.beingSetUp',
};

const treeBox = 'rounded-xl border border-border bg-surface p-3 shadow-sm';

function ChannelLine({ icon: Icon, label, channel, emptyKey, tr }: {
  icon: React.ComponentType<{ className?: string }>; label: string; channel: BotChannel; emptyKey: string; tr: Fmt['t'];
}) {
  const note = channel ? CHANNEL_NOTE[channel.state] : null;
  return (
    <p className="flex min-w-0 items-center gap-1.5 text-xs">
      <Icon className="h-3.5 w-3.5 shrink-0 text-muted" aria-hidden />
      <span className="sr-only">{label}:</span>
      {channel
        ? <span className="min-w-0 truncate">{channel.address}{note && <span className="text-muted">{' '}({tr(note)})</span>}</span>
        : <span className="text-muted">{tr(emptyKey)}</span>}
    </p>
  );
}

function Arrow({ label, direction = 'right' }: { label?: string; direction?: 'right' | 'down' | 'both' }) {
  const glyph = direction === 'down' ? '↓' : direction === 'both' ? '↕' : '→';
  return (
    <div className="flex items-center justify-center gap-2 text-xs text-muted" aria-hidden>
      <span className="text-lg leading-none text-brand-text">{glyph}</span>{label && <span>{label}</span>}
    </div>
  );
}

export function FamilyTreeSection({ snap, fmt, canManage }: { snap: FamilyOsSnapshot; fmt: Fmt; canManage: boolean }) {
  const tr = fmt.t;
  return withSection(tr, snap.members, (members) => {
    if (members.length === 0) return <Empty>{tr('familyOsSections.noActiveMembers')}</Empty>;
    const tree = buildFamilyTree(members, snap.settings.data, snap.botIdentities.data ?? []);
    const identity = snap.identity.data;
    const chiefChannel = (address: string | null, live: boolean): BotChannel => (address && live ? { address, state: 'live' } : null);
    return (
      <Card className="space-y-4" data-testid="family-tree">
        <CardHeader className="mb-0 sm:mb-0">
          <CardTitle className="flex items-center gap-2"><UserRound className="h-4 w-4 text-brand-text" aria-hidden />{tr('familyTree.title')}</CardTitle>
          {canManage && <Link href="/dashboard/family-os/controls" className={linkCls}>{tr('familyOs.botControls')}</Link>}
        </CardHeader>
        <p className="text-sm text-muted">{tr('familyTree.intro')}</p>
        {snap.settings.error !== null && <SectionError message={snap.settings.error} tr={tr} />}
        {snap.botIdentities.error !== null && <SectionError message={snap.botIdentities.error} tr={tr} />}

        {/* Parents and outside people, both talking to the Chief of Staff. */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <div className={treeBox} data-testid="family-tree-parents">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted">{tr('familyTree.parents')}</p>
            {tree.parents.length === 0
              ? <p className="mt-1 text-sm text-muted">{tr('familyTree.noParents')}</p>
              : (
                <ul className="mt-2 flex flex-wrap gap-3">
                  {tree.parents.map((p) => (
                    <li key={p.id} className="flex items-center gap-2">
                      <Avatar name={p.display_name} color={memberColor(p)} src={p.avatar_url} size={28} />
                      <span className="text-sm font-medium">{p.display_name}</span>
                    </li>
                  ))}
                </ul>
              )}
          </div>
          <div className={cn(treeBox, 'bg-elevated')}>
            <p className="text-xs font-semibold uppercase tracking-wide text-muted">{tr('familyTree.outsidePeople')}</p>
            <p className="mt-1 text-sm">{tr('familyTree.outsidePeopleReach')}</p>
          </div>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <Arrow direction="both" label={tr('familyTree.parentsAndChief')} />
          <Arrow direction="down" label={tr('familyTree.byPhoneOrEmail')} />
        </div>

        {/* The Chief of Staff. */}
        <div className={cn(treeBox, 'border-brand/40')} data-testid="family-tree-chief">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="flex items-center gap-2 font-semibold"><Sparkles className="h-4 w-4 text-brand-text" aria-hidden />{tr('familyTree.chiefOfStaff')}</p>
            <Badge tone={TREE_STATE_TONE[tree.chiefState]}>{tr(TREE_STATE_LABEL[tree.chiefState])}</Badge>
          </div>
          <div className="mt-2 grid grid-cols-1 gap-1 sm:grid-cols-2">
            <ChannelLine icon={Mail} label={tr('familyOsSections.familyEmail')} channel={chiefChannel(identity?.email.address ?? null, !!identity?.email.live)} emptyKey="familyTree.noFamilyEmail" tr={tr} />
            <ChannelLine icon={Phone} label={tr('familyOsSections.familyPhone')} channel={chiefChannel(identity?.phone.number ?? null, !!identity?.phone.live)} emptyKey="familyTree.noFamilyPhone" tr={tr} />
          </div>
        </div>
        <Arrow direction="both" label={tr('familyTree.chiefAndBots')} />

        {/* Each member beside their own bot. The left rail is the family talking to
            each other; the right rail is the Chief of Staff's line to every bot. */}
        <ol className="space-y-3 sm:border-l-2 sm:border-r-2 sm:border-l-info/50 sm:border-r-success/60 sm:px-3" aria-label={tr('familyTree.membersAndBots')}>
          {tree.rows.map(({ member, bot }) => (
            <li key={member.id} className="grid grid-cols-1 items-center gap-2 sm:grid-cols-[minmax(0,1fr)_2rem_minmax(0,1fr)]" data-testid="family-tree-row">
              <div className={cn(treeBox, 'flex items-center gap-3')}>
                <Avatar name={member.display_name} color={memberColor(member)} src={member.avatar_url} size={36} />
                <div className="min-w-0">
                  <p className="truncate font-semibold">{member.display_name}</p>
                  <p className="text-xs text-muted">{fmt.roleName(member.role)}</p>
                </div>
              </div>
              <div className="hidden sm:block"><Arrow /></div>
              <div className="sm:hidden"><Arrow direction="down" /></div>
              <div className={treeBox} data-testid="family-tree-bot">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="flex min-w-0 items-center gap-1.5 text-sm font-semibold"><Bot className="h-4 w-4 shrink-0 text-brand-text" aria-hidden /><span className="truncate">{tr('familyTree.botFor', { name: member.display_name })}</span></p>
                  <Badge tone={TREE_STATE_TONE[bot.state]}>{tr(TREE_STATE_LABEL[bot.state])}</Badge>
                </div>
                <div className="mt-1.5 space-y-1">
                  <ChannelLine icon={Mail} label={tr('familyOsSections.email')} channel={bot.email} emptyKey="familyTree.noEmailYet" tr={tr} />
                  <ChannelLine icon={Phone} label={tr('familyOsSections.phone')} channel={bot.phone} emptyKey="familyTree.noPhoneYet" tr={tr} />
                </div>
              </div>
            </li>
          ))}
        </ol>

        <ul className="space-y-1 border-t border-border pt-3 text-xs text-muted">
          <li className="flex items-center gap-2"><span className="inline-block h-3 w-0.5 bg-info/60" aria-hidden />{tr('familyTree.legendFamily')}</li>
          <li className="flex items-center gap-2"><span className="inline-block h-3 w-0.5 bg-success/70" aria-hidden />{tr('familyTree.legendChief')}</li>
          <li className="flex items-center gap-2"><ShieldCheck className="h-3 w-3" aria-hidden />{tr('familyTree.legendNoBotToBot')}</li>
        </ul>
      </Card>
    );
  });
}
