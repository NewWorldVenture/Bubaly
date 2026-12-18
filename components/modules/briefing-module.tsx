'use client';

import { useState, useEffect, useMemo, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { useApp } from '@/components/app/app-context';
import { useRealtimeQuery } from '@/lib/hooks/use-realtime-query';
import { ErrorState, SkeletonList } from '@/components/ui/states';
import {
  Sun, Moon, CalendarDays, RefreshCw, Sparkles, AlertTriangle,
  CheckCircle2, Clock, X, Loader2, TrendingUp,
  ChevronRight, Star, Tv2, LayoutGrid,
  Bell, Lightbulb, MessageCircleQuestion, ShieldCheck,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ApprovalCard } from '@/components/approvals/approval-card';
import { HomeApprovalActions } from '@/components/dashboard/home-approval-actions';
import { RecommendationActions } from '@/components/family/record-actions';
import { cn } from '@/lib/utils/cn';
import type { Database } from '@/lib/database.types';
import type { ConciergeDigest, ConciergeDomain, ConciergeUrgency } from '@/lib/concierge/digest';
import type { BriefDecisions } from '@/lib/briefing/response-schema';
import {
  BRIEFING_FAILED, BRIEFING_UNREADABLE, briefingContextKey, createBriefingSession, purgeLegacyBriefingCache,
  type BriefingData, type BriefingResponse,
} from '@/lib/briefing/cache-isolation';
import { useLocale, useTranslations } from '@/components/i18n/locale-provider';
import { useFamilyClock, useFormat } from '@/components/i18n/use-format';
import { kitchenMemberStatus, kitchenToday, kitchenUpcoming } from '@/lib/briefing/kitchen-agenda';
import { briefingCalendarBounds } from '@/lib/briefing/calendar-window';
import { readDisplayCalendarOccurrences, CALENDAR_DISPLAY_CONTRACT, CALENDAR_SOURCE_ARCHIVE_ENABLED, type CalendarDisplayOccurrence } from '@/lib/calendar/display-occurrences';
import { calendarConsumerKey } from '@/lib/calendar/consumer-spans';
import { reminderCardsReader, visibleReminders } from '@/lib/autopilot/reminder-cards';

// ─── Types ────────────────────────────────────────────────────────────────────

type OpsCategory = BriefingData['operationsScore']['categories'][number];

type TabType = 'morning' | 'evening' | 'weekly' | 'kitchen';
type CalEvent = CalendarDisplayOccurrence;
type ReminderRow = Database['public']['Tables']['reminders']['Row'];

// ─── Helpers ──────────────────────────────────────────────────────────────────

const COLOR_CLASSES: Record<string, string> = {
  blue:    'bg-blue-500/20 text-blue-300 border-blue-500/30',
  purple:  'bg-purple-500/20 text-purple-300 border-purple-500/30',
  rose:    'bg-rose-500/20 text-rose-300 border-rose-500/30',
  emerald: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30',
  amber:   'bg-amber-500/20 text-amber-300 border-amber-500/30',
  cyan:    'bg-cyan-500/20 text-cyan-300 border-cyan-500/30',
  indigo:  'bg-indigo-500/20 text-indigo-300 border-indigo-500/30',
};
const DOT_CLASSES: Record<string, string> = {
  blue: 'bg-blue-400', purple: 'bg-purple-400', rose: 'bg-rose-400',
  emerald: 'bg-emerald-400', amber: 'bg-amber-400', cyan: 'bg-cyan-400', indigo: 'bg-indigo-400',
};
const STRESS_CONFIG = {
  low:      { labelKey: 'briefingView.stressLow',  color: 'text-emerald-400', bg: 'bg-emerald-500/10 border-emerald-500/20' },
  moderate: { labelKey: 'briefingView.stressModerate',    color: 'text-amber-400',   bg: 'bg-amber-500/10 border-amber-500/20' },
  high:     { labelKey: 'briefingView.stressHigh', color: 'text-rose-400',    bg: 'bg-rose-500/10 border-rose-500/20' },
};
const URGENCY_CLASSES = {
  high:   'text-rose-400 bg-rose-500/10 border-rose-500/30',
  medium: 'text-amber-400 bg-amber-500/10 border-amber-500/30',
  low:    'text-muted bg-slate-500/10 border-slate-500/30',
};
const MEMBER_COLORS = ['#6366f1', '#8b5cf6', '#ec4899', '#10b981', '#f59e0b', '#06b6d4'];

// ─── Sub-components ───────────────────────────────────────────────────────────

function ScoreRing({ score, size = 110 }: { score: number; size?: number }) {
  const r = size * 0.4;
  const circ = 2 * Math.PI * r;
  const offset = circ * (1 - Math.min(100, Math.max(0, score)) / 100);
  const color = score >= 80 ? '#10b981' : score >= 60 ? '#f59e0b' : '#f43f5e';
  return (
    <svg width={size} height={size} className="rotate-[-90deg]">
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth={size * 0.09} />
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={size * 0.09}
        strokeDasharray={circ} strokeDashoffset={offset} strokeLinecap="round"
        style={{ transition: 'stroke-dashoffset 0.8s ease' }} />
    </svg>
  );
}

function CategoryBar({ label, score, icon }: OpsCategory) {
  const barColor = score >= 80 ? 'bg-emerald-500' : score >= 60 ? 'bg-amber-500' : 'bg-rose-500';
  return (
    <div className="flex items-center gap-3">
      <span className="text-base w-6 text-center">{icon}</span>
      <div className="flex-1 min-w-0">
        <div className="flex items-center justify-between mb-1">
          <span className="text-xs text-muted truncate">{label}</span>
          <span className="text-xs font-semibold text-fg ml-2">{score}</span>
        </div>
        <div className="h-1.5 bg-elevated rounded-full overflow-hidden">
          <div className={cn('h-full rounded-full transition-all duration-700', barColor)} style={{ width: `${score}%` }} />
        </div>
      </div>
    </div>
  );
}

const DOMAIN_META: Record<ConciergeDomain, { emoji: string; href: string }> = {
  bill:        { emoji: '💵', href: '/dashboard/billing' },
  medication:  { emoji: '💊', href: '/dashboard/medications' },
  maintenance: { emoji: '🔧', href: '/dashboard/home' },
  warranty:    { emoji: '🛡️', href: '/dashboard/home' },
  trip:        { emoji: '✈️', href: '/dashboard/vacations' },
  pantry:      { emoji: '🥫', href: '/dashboard/pantry' },
};
const DIGEST_URGENCY: Record<ConciergeUrgency, { labelKey: string; cls: string; dot: string }> = {
  overdue: { labelKey: 'briefingView.urgencyOverdue',   cls: 'text-rose-400 bg-rose-500/10 border-rose-500/30',     dot: 'bg-rose-400' },
  today:   { labelKey: 'briefingView.urgencyToday',     cls: 'text-amber-400 bg-amber-500/10 border-amber-500/30',   dot: 'bg-amber-400' },
  soon:    { labelKey: 'briefingView.urgencySoon', cls: 'text-cyan-300 bg-cyan-500/10 border-cyan-500/30',      dot: 'bg-cyan-400' },
};

/**
 * The cross-domain "What needs attention today?" card — the heart of the AI
 * Concierge. Pulls deadline-bearing obligations from every domain (bills, meds,
 * home, warranties, trips, pantry) into one prioritized, deterministic answer.
 */
function NeedsAttention({ digest }: { digest: ConciergeDigest }) {
  const tr = useTranslations();
  const { counts, items, headline } = digest;
  return (
    <div className="rounded-2xl bg-gradient-to-br from-violet-500/10 to-indigo-500/[0.04] border border-violet-500/20 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div className="flex items-center gap-2">
          <LayoutGrid className="h-4 w-4 text-violet-400" />
          <span className="text-sm font-semibold text-fg uppercase tracking-wider">{tr('briefing.needsAttentionToday')}</span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {counts.overdue > 0 && <span className="text-xs px-2 py-0.5 rounded-full border text-rose-400 bg-rose-500/10 border-rose-500/30">{tr('briefingView.countOverdue', { count: counts.overdue })}</span>}
          {counts.today > 0 && <span className="text-xs px-2 py-0.5 rounded-full border text-amber-400 bg-amber-500/10 border-amber-500/30">{tr('briefingView.countToday', { count: counts.today })}</span>}
          {counts.soon > 0 && <span className="text-xs px-2 py-0.5 rounded-full border text-cyan-300 bg-cyan-500/10 border-cyan-500/30">{tr('briefingView.countSoon', { count: counts.soon })}</span>}
        </div>
      </div>
      {items.length === 0 ? (
        <div className="flex items-center gap-2 text-sm text-emerald-300 py-2">
          <CheckCircle2 className="h-4 w-4" /> {headline}
        </div>
      ) : (
        <ul className="space-y-2">
          {items.slice(0, 8).map((item, i) => {
            const meta = DOMAIN_META[item.domain];
            const u = DIGEST_URGENCY[item.urgency];
            return (
              <li key={i}>
                <a href={meta.href}
                  className="grid grid-cols-[6px_20px_minmax(0,1fr)_16px] items-center gap-x-3 gap-y-1 rounded-xl border border-border bg-surface/40 px-3 py-2.5 hover:bg-surface/70 transition-colors group sm:grid-cols-[6px_20px_minmax(0,1fr)_auto_16px]">
                  <span className={cn('w-1.5 h-1.5 rounded-full flex-shrink-0', u.dot)} />
                  <span className="text-base flex-shrink-0">{meta.emoji}</span>
                  <span className="flex-1 min-w-0">
                    <span className="text-sm font-medium text-fg block truncate">{item.title}</span>
                    <span className="text-xs text-muted block truncate">{item.detail}</span>
                  </span>
                  <span className={cn('col-start-3 row-start-2 justify-self-start text-xs px-2 py-0.5 rounded-full border sm:col-start-4 sm:row-start-1', u.cls)}>{tr(u.labelKey)}</span>
                  <ChevronRight className="col-start-4 row-start-1 h-4 w-4 text-muted opacity-100 sm:col-start-5 sm:opacity-0 sm:group-hover:opacity-100 focus-visible:opacity-100 coarse:opacity-100 transition-opacity" />
                </a>
              </li>
            );
          })}
          {items.length > 8 && (
            <li className="text-xs text-muted text-center pt-1">+{items.length - 8} {tr('briefing.moreAcrossBillsHomeHealthAmp')}</li>
          )}
        </ul>
      )}
    </div>
  );
}

// ─── Decisions ────────────────────────────────────────────────────────────────
//
// What is waiting on a person, rendered FIRST — before the digest, the score
// and the schedule — because a pending approval is the one line in the brief
// that unblocks work. Every item is a row read from the tables
// (`lib/briefing/decisions.ts`), never the model's word, and the decision is
// made right here where it can be: an AI approval is the shared ApprovalCard
// (Approve / Edit / Decline resumes the run), a money approval gets the
// wallet's one-tap buttons, a recommendation gets Accept / Dismiss, and a run
// waiting on an answer links to its question. Same components, same rows,
// same ranking as Home's "Needs you" list, so the two never disagree.

type DecisionMeta = {
  icon: React.ComponentType<{ className?: string }>;
  iconBg: string;
  ctaKey: string;
  subtitleKey: string;
};

const DECISION_META: Record<string, DecisionMeta> = {
  approval: { icon: ShieldCheck, iconBg: 'bg-amber-500/15 text-amber-400', ctaKey: 'briefing.decisionCtaReview', subtitleKey: 'briefing.decisionSubtitleMoney' },
  run_awaiting_approval: { icon: ShieldCheck, iconBg: 'bg-amber-500/15 text-amber-400', ctaKey: 'briefing.decisionCtaReview', subtitleKey: 'briefing.decisionSubtitleOk' },
  run_awaiting_answer: { icon: MessageCircleQuestion, iconBg: 'bg-amber-500/15 text-amber-400', ctaKey: 'briefing.decisionCtaAnswer', subtitleKey: 'briefing.decisionSubtitleAnswer' },
  recommendation: { icon: Lightbulb, iconBg: 'bg-brand/15 text-brand-text', ctaKey: 'briefing.decisionCtaView', subtitleKey: 'briefing.decisionSubtitleRecommendation' },
};
const DEFAULT_DECISION_META: DecisionMeta = { icon: Bell, iconBg: 'bg-brand/15 text-brand-text', ctaKey: 'briefing.decisionCtaView', subtitleKey: '' };

/** Cards shown in the brief; the rest are one tap away on Home, which lists them all. */
const DECISIONS_SHOWN = 6;
const DECISION_ID_PREFIX = /^[a-z_]+:/;

function DecisionsSection({ decisions }: { decisions: BriefDecisions }) {
  const tr = useTranslations();
  const { items, approvals, moneyApprovalKinds, canDecide } = decisions;
  const shown = items.slice(0, DECISIONS_SHOWN);
  const more = items.length - shown.length;
  const heading = items.length === 1
    ? tr('briefing.oneDecisionNeedsYou')
    : tr('briefing.decisionsNeedYou', { count: items.length });

  return (
    <section aria-labelledby="brief-decisions-heading" className="rounded-2xl border border-amber-500/30 bg-amber-500/5 p-6">
      <div className="flex items-center gap-2 mb-1">
        <ShieldCheck className="h-4 w-4 text-amber-400" aria-hidden />
        <h2 id="brief-decisions-heading" className="text-sm font-semibold text-fg uppercase tracking-wider">{heading}</h2>
      </div>
      <p className="text-sm text-muted mb-4">{tr('briefing.decisionsIntro')}</p>
      <ul className="space-y-2.5">
        {shown.map((item) => {
          const rawId = item.id.replace(DECISION_ID_PREFIX, '');
          const meta = DECISION_META[item.kind] ?? DEFAULT_DECISION_META;
          const Icon = meta.icon;

          if (item.kind === 'ai_approval') {
            const card = approvals[rawId];
            if (card) return <li key={item.id}><ApprovalCard approval={card} canDecide={canDecide} compact /></li>;
          }

          const cardClass = 'flex items-center gap-4 rounded-2xl border border-border bg-surface/40 p-4 transition';
          const subtitle = meta.subtitleKey ? tr(meta.subtitleKey) : '';
          const body = (
            <>
              <div className={cn('grid h-11 w-11 shrink-0 place-items-center rounded-xl', meta.iconBg)}>
                <Icon className="h-5 w-5" aria-hidden />
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-fg">{item.title}</p>
                {subtitle && <p className="mt-0.5 truncate text-xs text-muted">{subtitle}</p>}
              </div>
            </>
          );

          // Buttons cannot nest inside a link, so rows with one-tap actions
          // are a list item whose title links out.
          const moneyKind = item.kind === 'approval' ? moneyApprovalKinds[rawId] : undefined;
          if (moneyKind !== undefined && canDecide) {
            return (
              <li key={item.id} className={cardClass}>
                <Link href={item.href} className="flex min-w-0 flex-1 items-center gap-4 hover:opacity-90 focus-ring">{body}</Link>
                <HomeApprovalActions approvalId={rawId} kind={moneyKind} />
              </li>
            );
          }
          if (item.kind === 'recommendation' && canDecide) {
            return (
              <li key={item.id} className={cn(cardClass, 'flex-col items-stretch gap-3 sm:flex-row sm:items-center')}>
                <Link href={item.href} className="flex min-w-0 flex-1 items-center gap-4 hover:opacity-90 focus-ring">{body}</Link>
                <div className="flex justify-end"><RecommendationActions id={rawId} /></div>
              </li>
            );
          }
          return (
            <li key={item.id}>
              <Link href={item.href} className={cn(cardClass, 'min-h-[44px] hover:bg-elevated focus-ring')}>
                {body}
                <div className="flex shrink-0 items-center gap-1 text-xs font-semibold text-brand-text">
                  {tr(meta.ctaKey)} <ChevronRight className="h-3.5 w-3.5" aria-hidden />
                </div>
              </Link>
            </li>
          );
        })}
      </ul>
      {more > 0 && (
        <Link href="/home" className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-brand-text focus-ring">
          {tr('briefing.moreDecisionsOnHome', { count: more })} <ChevronRight className="h-3.5 w-3.5" aria-hidden />
        </Link>
      )}
    </section>
  );
}

type AlsoTodayRow = NonNullable<BriefingResponse['alsoToday']>[number];

/**
 * "Also today" — the notifications that did not earn an interruption.
 *
 * These rows were classified 'digest' by lib/notifications/priority.ts, folded
 * in by `buildBrief` and marked read by the route that rendered them, so each
 * one is said exactly once: here, with a link to the thing it is about, instead
 * of once in the bell and again in the list.
 *
 * `unavailable` is the read-boundary case. If the notification queue could not
 * be read, this says so and stays retryable — it must never render as an empty
 * "nothing else today", which is a claim the failed read cannot support.
 */
function AlsoToday({ items, unavailable }: { items: AlsoTodayRow[]; unavailable: boolean }) {
  const tr = useTranslations();
  return (
    <div className="rounded-2xl border border-border bg-surface/30 p-5">
      <div className="mb-3 flex items-center gap-2">
        <Clock className="h-4 w-4 text-muted" />
        <span className="text-sm font-semibold uppercase tracking-wider text-fg">{tr('briefing.alsoToday')}</span>
      </div>
      {unavailable ? (
        <p className="flex items-center gap-2 py-1 text-sm text-amber-300">
          <AlertTriangle className="h-4 w-4 flex-shrink-0" /> {tr('briefing.alsoTodayUnavailable')}
        </p>
      ) : (
        <>
          <ul className="space-y-2">
            {items.map((item) => (
              <li key={item.id}>
                <a
                  href={item.href}
                  className="flex min-h-11 items-center gap-3 rounded-xl border border-border bg-surface/40 px-3 py-2.5 transition-colors hover:bg-surface/70"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-fg">{item.title}</span>
                    {item.detail && <span className="block truncate text-xs text-muted">{item.detail}</span>}
                  </span>
                  <ChevronRight className="h-4 w-4 flex-shrink-0 text-muted" aria-hidden="true" />
                </a>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-muted">{tr('briefing.alsoTodayHint')}</p>
        </>
      )}
    </div>
  );
}

function GenerateCTA({ onGenerate, loading, type }: { onGenerate: () => void; loading: boolean; type: TabType }) {
  const tr = useTranslations();
  const cfg: Record<TabType, { icon: React.ReactNode; title: string; desc: string }> = {
    morning: { icon: <Sun className="h-8 w-8 text-amber-400" />,    title: tr('briefingView.morningTitle'), desc: tr('briefingView.morningDescription') },
    evening: { icon: <Moon className="h-8 w-8 text-indigo-400" />,  title: tr('briefingView.eveningTitle'),   desc: tr('briefingView.eveningDescription') },
    weekly:  { icon: <CalendarDays className="h-8 w-8 text-emerald-400" />, title: tr('briefingView.weeklyTitle'), desc: tr('briefingView.weeklyDescription') },
    kitchen: { icon: <Tv2 className="h-8 w-8 text-cyan-400" />,     title: tr('briefingView.kitchenTitle'), desc: tr('briefingView.kitchenDescription') },
  };
  const { icon, title, desc } = cfg[type];
  return (
    <div className="flex flex-col items-center justify-center py-24 px-8 text-center">
      <div className="w-20 h-20 rounded-2xl bg-surface/50 border border-border flex items-center justify-center mb-6">{icon}</div>
      <h2 className="text-2xl font-bold text-fg mb-3">{title}</h2>
      <p className="text-muted max-w-md mb-8">{desc}</p>
      <Button onClick={onGenerate} disabled={loading}
        className="bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-700 hover:to-indigo-700 text-white px-8 py-3 rounded-xl font-semibold text-base h-auto gap-2">
        {loading ? <Loader2 className="h-5 w-5 animate-spin" /> : <Sparkles className="h-5 w-5" />}
        {loading ? tr('briefingView.generating') : tr('briefingView.generate', { title })}
      </Button>
      {loading && <p className="text-muted text-sm mt-4">{tr('briefing.analyzingYourFamilyDataWithAi')}</p>}
    </div>
  );
}

// ─── Morning Content ──────────────────────────────────────────────────────────

function MorningContent({ data, relationships }: { data: BriefingData; relationships?: React.ReactNode }) {
  const tr = useTranslations();
  const ops = data.operationsScore;
  const stress = ops?.stressLevel ? STRESS_CONFIG[ops.stressLevel] : STRESS_CONFIG.low;
  return (
    <div className="space-y-6">
      {/* Relationship reasoning (R2 — graph-backed) */}
      {relationships}
      {/* Ops Score */}
      {ops && (
        <div className="rounded-2xl bg-gradient-to-br from-white/5 to-white/[0.02] border border-border p-6">
          <div className="flex items-center gap-2 mb-5">
            <TrendingUp className="h-4 w-4 text-violet-400" />
            <span className="text-sm font-semibold text-fg uppercase tracking-wider">{tr('briefing.familyOperationsScore')}</span>
          </div>
          <div className="flex gap-8 items-center">
            <div className="relative flex-shrink-0">
              <ScoreRing score={ops.overall} size={110} />
              <div className="absolute inset-0 flex flex-col items-center justify-center">
                <span className="text-3xl font-bold text-fg">{ops.overall}</span>
                <span className="text-xs text-muted">/100</span>
              </div>
            </div>
            <div className="flex-1 space-y-3 min-w-0">
              {(ops.categories ?? []).map(cat => <CategoryBar key={cat.label} {...cat} />)}
            </div>
          </div>
          {(ops.stressReason || ops.recommendation) && (
            <div className="mt-5 pt-5 border-t border-border flex flex-col sm:flex-row gap-3">
              {ops.stressReason && (
                <div className={cn('flex-1 rounded-xl border px-4 py-3 text-sm', stress.bg)}>
                  <span className={cn('font-semibold', stress.color)}>{tr(stress.labelKey)}: </span>
                  <span className="text-fg/80">{ops.stressReason}</span>
                </div>
              )}
              {ops.recommendation && (
                <div className="flex-1 rounded-xl border border-violet-500/20 bg-violet-500/10 px-4 py-3 text-sm">
                  <span className="font-semibold text-violet-400">{tr('briefing.aiTip')} </span>
                  <span className="text-fg/80">{ops.recommendation}</span>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Schedule timeline */}
        <div className="lg:col-span-2 rounded-2xl bg-surface/50 border border-border p-5">
          <h3 className="text-sm font-semibold text-fg uppercase tracking-wider mb-5 flex items-center gap-2">
            <Clock className="h-4 w-4 text-blue-400" /> {tr('briefing.todayAposSSchedule')}
          </h3>
          {data.schedule.length === 0 ? (
            <p className="text-muted text-sm py-8 text-center">{tr('briefing.noEventsScheduledEnjoyTheOpen')}</p>
          ) : (
            <div className="relative pl-5">
              <div className="absolute left-1.5 top-2 bottom-2 w-px bg-elevated" />
              <div className="space-y-5">
                {data.schedule.map((item, i) => (
                  <div key={i} className="flex gap-4 items-start">
                    <div className="relative -left-[1.375rem] mt-1.5 flex-shrink-0">
                      <div className={cn('w-3 h-3 rounded-full border-2 border-slate-900', DOT_CLASSES[item.color] ?? 'bg-slate-400')} />
                    </div>
                    <div className="flex-1 flex items-start justify-between gap-3 pb-5 border-b border-border last:border-0 last:pb-0">
                      <div>
                        <div className="text-xs text-muted mb-0.5">{item.time}</div>
                        <div className="text-sm font-medium text-fg">{item.emoji} {item.title}</div>
                        {item.member && <div className="text-xs text-muted mt-0.5">{item.member}</div>}
                      </div>
                      <span className={cn('text-xs px-2.5 py-0.5 rounded-full border flex-shrink-0 mt-0.5', COLOR_CLASSES[item.color] ?? COLOR_CLASSES.blue)}>
                        {item.member || tr('family.family')}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Right sidebar */}
        <div className="space-y-4">
          {/* Family Summary */}
          <div className="rounded-2xl bg-surface/50 border border-border p-5">
            <h3 className="text-sm font-semibold text-fg uppercase tracking-wider mb-3 flex items-center gap-2">
              <Star className="h-4 w-4 text-amber-400" /> {tr('briefing.summary')}
            </h3>
            <ul className="space-y-2.5">
              {(data.familySummary ?? []).map((item, i) => (
                <li key={i} className="flex gap-2 text-sm text-fg/80">
                  <span className="text-violet-400 flex-shrink-0 mt-0.5">•</span>
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>

          {/* Reminders */}
          {data.reminders.length > 0 && (
            <div className="rounded-2xl bg-surface/50 border border-border p-5">
              <h3 className="text-sm font-semibold text-fg uppercase tracking-wider mb-3">{tr('briefing.reminders')}</h3>
              <div className="space-y-2">
                {data.reminders.map((r, i) => (
                  <div key={i} className={cn('text-xs rounded-lg border px-3 py-2', URGENCY_CLASSES[r.urgency])}>
                    {r.urgency === 'high' && '⚠️ '}{r.text}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Conflicts */}
      {data.conflicts.length > 0 && (
        <div className="rounded-2xl border border-amber-500/30 bg-amber-500/5 p-5">
          <h3 className="text-sm font-semibold text-amber-400 uppercase tracking-wider mb-4 flex items-center gap-2">
            <AlertTriangle className="h-4 w-4" /> {tr('briefing.potentialConflicts')}
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {data.conflicts.map((c, i) => (
              <div key={i} className="rounded-xl bg-amber-500/5 border border-amber-500/20 p-4">
                <p className="text-sm text-amber-200 mb-3">{c.description}</p>
                <div className="flex items-start gap-2">
                  <CheckCircle2 className="h-4 w-4 text-emerald-400 mt-0.5 flex-shrink-0" />
                  <p className="text-sm text-emerald-300">{c.suggestion}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Kids Needs */}
      {data.kidsNeeds.length > 0 && (
        <div className="rounded-2xl bg-surface/50 border border-border p-5">
          <h3 className="text-sm font-semibold text-fg uppercase tracking-wider mb-4">{tr('briefing.whatKidsNeedToday')}</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {data.kidsNeeds.map((kid, i) => (
              <div key={i} className="rounded-xl bg-surface/50 border border-border p-4">
                <div className="font-semibold text-fg mb-2">
                  {kid.name}
                  {kid.age != null && <span className="text-muted text-xs ml-1">{tr('briefingView.age', { age: kid.age })}</span>}
                </div>
                <ul className="space-y-1.5">
                  {kid.items.map((item, j) => (
                    <li key={j} className="flex items-center gap-2 text-sm text-fg/80">
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 flex-shrink-0" />{item}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Meals */}
      {data.meals.length > 0 && (
        <div className="rounded-2xl bg-surface/50 border border-border p-5">
          <h3 className="text-sm font-semibold text-fg uppercase tracking-wider mb-4">{tr('briefing.meals')}</h3>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            {data.meals.map((meal, i) => (
              <div key={i} className={cn('rounded-xl border p-4', meal.status === 'planned' ? 'bg-emerald-500/5 border-emerald-500/20' : 'bg-surface/50 border-border')}>
                <div className="text-xs text-muted mb-1">{meal.meal}</div>
                <div className="font-medium text-fg mb-2">
                  {meal.name ?? <span className="text-muted italic text-sm">{tr('briefing.notPlanned')}</span>}
                </div>
                {meal.missing && meal.missing.length > 0 && (
                  <div>
                    <div className="text-xs text-amber-400 mb-1">{tr('briefing.needToBuy')}</div>
                    {meal.missing.map((m, j) => <div key={j} className="text-xs text-muted">• {m}</div>)}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Evening Content ──────────────────────────────────────────────────────────

function EveningContent({ data, recap }: { data: BriefingData; recap?: React.ReactNode }) {
  const tr = useTranslations();
  return (
    <div className="space-y-6">
      {recap}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-2xl bg-emerald-500/5 border border-emerald-500/20 p-5">
          <h3 className="text-sm font-semibold text-emerald-400 uppercase tracking-wider mb-4 flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4" /> {tr('briefing.completedToday')}
          </h3>
          {(data.completed ?? []).length === 0 ? (
            <p className="text-muted text-sm py-4">{tr('briefing.nothingLoggedYet')}</p>
          ) : (
            <ul className="space-y-2">
              {(data.completed ?? []).map((item, i) => (
                <li key={i} className="flex items-center gap-2 text-sm text-emerald-200">
                  <CheckCircle2 className="h-4 w-4 text-emerald-400 flex-shrink-0" />{item}
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="rounded-2xl bg-amber-500/5 border border-amber-500/20 p-5">
          <h3 className="text-sm font-semibold text-amber-400 uppercase tracking-wider mb-4 flex items-center gap-2">
            <AlertTriangle className="h-4 w-4" /> {tr('briefing.stillOutstanding')}
          </h3>
          {(data.outstanding ?? []).length === 0 ? (
            <p className="text-muted text-sm py-4">{tr('briefing.allClear')}</p>
          ) : (
            <ul className="space-y-2">
              {(data.outstanding ?? []).map((item, i) => (
                <li key={i} className={cn('text-sm px-3 py-2 rounded-lg border', URGENCY_CLASSES[item.urgency])}>
                  ⚠ {item.text}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      {data.tomorrowPreview && (
        <div className="rounded-2xl bg-indigo-500/5 border border-indigo-500/20 p-5">
          <h3 className="text-sm font-semibold text-indigo-400 uppercase tracking-wider mb-4 flex items-center gap-2">
            <ChevronRight className="h-4 w-4" /> {tr('briefing.tomorrowPreview')} {tr(data.tomorrowPreview.events === 1 ? 'briefingView.oneEvent' : 'briefingView.manyEvents', { count: data.tomorrowPreview.events })}
          </h3>
          <ul className="space-y-1.5">
            {(data.tomorrowPreview.notes ?? []).map((note, i) => (
              <li key={i} className="text-sm text-fg/80 flex gap-2">
                <span className="text-indigo-400">→</span>{note}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

// ─── Weekly Content ───────────────────────────────────────────────────────────

function WeeklyContent({ data }: { data: BriefingData }) {
  const tr = useTranslations();
  return (
    <div className="space-y-6">
      {(data.weeklyHighlights ?? []).length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {(data.weeklyHighlights ?? []).map((section, i) => (
            <div key={i} className="rounded-2xl bg-surface/50 border border-border p-5">
              <h3 className="font-semibold text-fg mb-3">{section.emoji} {section.category}</h3>
              <ul className="space-y-1.5">
                {section.items.map((item, j) => (
                  <li key={j} className="text-sm text-fg/80 flex gap-2">
                    <span className="text-violet-400 flex-shrink-0">•</span>{item}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
      {(data.weeklyConflicts ?? []).length > 0 && (
        <div className="rounded-2xl border border-amber-500/30 bg-amber-500/5 p-5">
          <h3 className="text-sm font-semibold text-amber-400 uppercase tracking-wider mb-4 flex items-center gap-2">
            <AlertTriangle className="h-4 w-4" /> {tr('briefing.schedulingConflictsThisWeek')}
          </h3>
          <div className="space-y-3">
            {(data.weeklyConflicts ?? []).map((c, i) => (
              <div key={i} className="rounded-xl bg-amber-500/5 border border-amber-500/20 p-4">
                <p className="text-sm text-amber-200 mb-2">{c.description}</p>
                <div className="flex gap-2">
                  <CheckCircle2 className="h-4 w-4 text-emerald-400 mt-0.5 flex-shrink-0" />
                  <p className="text-sm text-emerald-300">{c.suggestion}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Kitchen Mode ─────────────────────────────────────────────────────────────

function KitchenMode({ onExit, todayEvents, members, urgentReminders, now }: {
  onExit: () => void;
  todayEvents: CalEvent[];
  members: { id: string; display_name: string; role: string }[];
  urgentReminders: ReminderRow[];
  now: Date;
}) {
  const tr = useTranslations();
  const format = useFormat();
  const familyClock = useFamilyClock();
  const locale = useLocale();
  // An all-day row is on all day: it is never "next at" a time, and it heads
  // the list (lib/briefing/kitchen-agenda.ts).
  function memberStatus(memberId: string): { label: string; active: boolean; next: boolean } {
    const status = kitchenMemberStatus(todayEvents, memberId, now);
    if (status.kind === 'now') return { label: status.title, active: true, next: false };
    if (status.kind === 'allDay') return { label: tr('briefingView.allDayEvent', { title: status.title }), active: true, next: false };
    if (status.kind === 'next') {
      const t = format.fmtTime(status.startsAt);
      return { label: tr('briefingView.nextEvent', { title: status.title, time: t }), active: false, next: true };
    }
    return { label: tr('briefingView.available'), active: false, next: false };
  }

  const upcoming = kitchenUpcoming(todayEvents, now, 5);
  // The kitchen shows the FAMILY's clock and day (TIME-003).
  const clockStr = format.fmtTime(now);
  const dayStr   = format.fmtDate(now, 'EEEE, MMMM d');

  return (
    // `dark`: Kitchen Mode stays dark in the light theme, so its text takes the
    // dark theme's tokens (text-fg, text-muted, border-border); with the light
    // ones its clock read 1.18:1 on this background (A11Y-001).
    <div className="dark keep-dark-palette fixed inset-0 z-50 bg-[#07070d] flex flex-col overflow-hidden pt-[var(--safe-top)] pb-[var(--safe-bottom)]">
      {/* Header bar */}
      <div className="flex items-center justify-between px-8 py-4 border-b border-border">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-violet-600 flex items-center justify-center">
            <Sparkles className="h-4 w-4 text-fg" />
          </div>
          <span className="font-semibold text-fg text-lg">{tr('briefing.bubaly')}</span>
        </div>
        <div className="text-center">
          <div className="text-4xl font-bold text-fg tabular-nums tracking-tight">{clockStr}</div>
          <div className="text-sm text-muted mt-0.5">{dayStr}</div>
        </div>
        <button onClick={onExit} className="flex items-center gap-2 text-muted hover:text-fg transition-colors text-sm px-3 py-2 rounded-lg hover:bg-surface/50">
          <X className="h-4 w-4" /> {tr('briefing.exitKitchenMode')}
        </button>
      </div>

      {/* Main grid */}
      <div className="flex-1 grid grid-cols-2 overflow-hidden">
        {/* Left: Who is Where */}
        <div className="border-r border-border p-8 overflow-y-auto">
          <h2 className="text-xs font-bold text-muted uppercase tracking-widest mb-6">{tr('briefing.whoAposSWhereNow')}</h2>
          <div className="space-y-3">
            {members.map((m, i) => {
              const status = memberStatus(m.id);
              const hex = MEMBER_COLORS[i % MEMBER_COLORS.length];
              return (
                <div key={m.id} className={cn('rounded-2xl p-5 border transition-all', status.active ? 'border-border bg-surface/40' : 'border-border bg-surface/30')}>
                  <div className="flex items-center gap-4">
                    <div className="w-14 h-14 rounded-2xl flex items-center justify-center text-2xl font-bold text-fg flex-shrink-0"
                      style={{ backgroundColor: hex + '22', border: `2px solid ${hex}44` }}>
                      {m.display_name.charAt(0)}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="font-semibold text-fg text-lg leading-tight">{m.display_name}</div>
                      <div className={cn('text-sm mt-1 truncate', status.active ? 'text-emerald-400' : status.next ? 'text-amber-400' : 'text-muted')}>
                        {status.label}
                      </div>
                    </div>
                    {status.active && <div className="w-3 h-3 rounded-full bg-emerald-400 animate-pulse flex-shrink-0" />}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Right: Coming Up + Don't Forget */}
        <div className="flex flex-col overflow-hidden">
          <div className="flex-1 p-8 overflow-y-auto">
            <h2 className="text-xs font-bold text-muted uppercase tracking-widest mb-6">{tr('briefing.comingUpToday')}</h2>
            {upcoming.length === 0 ? (
              <p className="text-muted text-xl font-medium">{tr('briefing.nothingMoreScheduledToday')}</p>
            ) : (
              <div className="space-y-3">
                {upcoming.map((e) => {
                  const parts = e.all_day ? [] : new Intl.DateTimeFormat(locale.code, { hour: 'numeric', minute: '2-digit', timeZone: familyClock.timeZone }).formatToParts(new Date('displayStartsAt' in e?String(e.displayStartsAt):e.starts_at));
                  const clock = e.all_day ? tr('calendar.allDay') : parts.filter(part => part.type !== 'dayPeriod').map(part => part.value).join('').trim();
                  const period = parts.find(part => part.type === 'dayPeriod')?.value;
                  return (
                    <div key={calendarConsumerKey(e)} className="flex items-center gap-5 rounded-2xl bg-surface/40 border border-border p-5">
                      <div className="text-right min-w-[72px] flex-shrink-0">
                        <div className="text-2xl font-bold text-fg tabular-nums">{clock}</div>
                        {period && <div className="text-xs text-muted uppercase">{period}</div>}
                      </div>
                      <div className="w-px h-12 bg-elevated" />
                      <div className="flex-1 min-w-0">
                        <div className="font-semibold text-fg text-lg leading-tight truncate">{e.title}</div>
                        {e.location && <div className="text-sm text-muted mt-1">📍 {e.location}</div>}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {urgentReminders.length > 0 && (
            <div className="border-t border-amber-500/20 bg-amber-500/[0.04] px-8 py-5 flex-shrink-0">
              <h2 className="text-xs font-bold text-amber-600 uppercase tracking-widest mb-3">{tr('briefing.donAposTForget')}</h2>
              <div className="flex flex-wrap gap-2">
                {urgentReminders.map((r, i) => (
                  <span key={i} className="bg-amber-500/10 border border-amber-500/30 text-amber-200 rounded-full px-4 py-2 text-sm font-medium">
                    {r.title}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ─── Main Export ──────────────────────────────────────────────────────────────

type BriefingModuleProps = {
  recap?: React.ReactNode;
  relationships?: React.ReactNode;
  /** A super admin previewing a family without the feature: no automatic generate
   *  (the route would answer 403), and a line saying why. */
  preview?: boolean;
};

export function BriefingModule(props: BriefingModuleProps = {}) {
  const tr = useTranslations();
  // The FAMILY's day keys the cache and the briefing (TIME-003).
  const familyClock = useFamilyClock();
  const locale = useLocale();
  const context = useApp();
  const [tab, setTab] = useState<TabType>('morning');
  const [now, setNow] = useState(new Date());

  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(id);
  }, []);

  // The cache key rolls over when the CONTENT does. `today` above is the
  // reader's day now, so a Greenwich cache key would hold yesterday's briefing
  // through the gap between the two midnights — up to twelve hours of showing a
  // brief the page itself considers stale.
  const contextKey = briefingContextKey(context, familyClock.dayKeyOf(now), locale.code);

  useEffect(() => {
    try {
      purgeLegacyBriefingCache(window.sessionStorage);
    } catch { /* Access to sessionStorage itself may be blocked. */ }
  }, [contextKey]);

  if (!contextKey) {
    return <ErrorState message={tr('briefingModule.couldNotResolveYourCurrent')} />;
  }

  // A keyed boundary removes old content during rendering, before effect cleanup.
  return <ScopedBriefingModule key={contextKey} contextKey={contextKey} now={now} tab={tab} setTab={setTab} {...props} />;
}

function ScopedBriefingModule({ recap, relationships, preview = false, contextKey, now, tab, setTab }: BriefingModuleProps & {
  contextKey: string;
  now: Date;
  tab: TabType;
  setTab: (tab: TabType) => void;
}) {
  const tr = useTranslations();
  const { familyId, members, role, selfMember } = useApp();
  const [session] = useState(() => createBriefingSession());
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot, session.getSnapshot);
  const active = tab === 'kitchen' ? null : state[tab];
  // A tab not yet attempted is about to be — except in a preview, which never
  // generates on its own: there it waits for the Generate button.
  const loading = active ? (!active.attempted && !preview) || active.loading : false;
  const failure = active?.error ?? null;
  const error = failure === BRIEFING_FAILED ? tr('briefing.failedToGenerateBriefing')
    : failure === BRIEFING_UNREADABLE ? tr('briefing.couldNotReadGeneratedBriefing')
      : failure;
  const currentBriefing = active?.data?.briefing ?? null;
  const generatedAt = active?.data?.generatedAt;
  const digest = active?.data?.digest;
  const decisions = active?.data?.decisions;
  const alsoToday = active?.data?.alsoToday ?? [];
  const alsoTodayUnavailable = active?.data?.alsoTodayUnavailable ?? false;
  const generate = session.generate;
  // The READER's day. A UTC ISO date prefix names the day at Greenwich,
  // and this is a CLIENT module — the runtime IS the reader — so for anyone west
  // of Greenwich after 16:00, or east of it before 08:00, "today" was somebody
  // else's. Both sides move together: the key built here and the keys it is
  // compared against below, because a local key measured against a Greenwich one
  // is the same defect in a different place.
  const familyClock = useFamilyClock();
  const format = useFormat();
  const today = familyClock.dayKeyOf(now);

  useEffect(() => () => session.clear(), [session]);

  // Each tab gets one automatic attempt per mounted context. Failures stay retryable.
  useEffect(() => {
    if (preview || tab === 'kitchen' || state[tab].attempted) return;
    void session.generate(tab);
  }, [preview, session, state, tab]);

  // Live data for kitchen mode
  const { data: rawEvents, error: eventsError, loading: eventsLoading, stale: eventsStale, refresh: refreshEvents } = useRealtimeQuery<CalEvent>({
    table: 'calendar_events',
    familyId,
    deps: [contextKey, today, familyClock.timeZone, CALENDAR_DISPLAY_CONTRACT, CALENDAR_SOURCE_ARCHIVE_ENABLED],
    // TODAY's rows only (KitchenMode); bounded to the family's today, all-day
    // rows by their own date (kitchenFetchWindow), not the whole history.
    fetcher: (sb) => readDisplayCalendarOccurrences(sb, familyId,
      briefingCalendarBounds(today, familyClock.timeZone, 0, 1), familyClock.timeZone, {overlap:true}),
  });
  const { data: rawReminders, error: remindersError, refresh: refreshReminders } = useRealtimeQuery<ReminderRow>({
    table: 'reminders',
    familyId,
    deps: [contextKey],
    // A reminder an Autopilot card made is listed only to the card's readers
    // (lib/autopilot/reminder-cards.ts): the scan's "Renew Passport" is not a
    // guest's, a policy's renewal is the managers' and its member's. The
    // reader's role and member are in `contextKey`, so a change re-reads.
    fetcher: async (sb) => {
      const read = await sb.from('reminders').select('*').eq('family_id', familyId).eq('is_done', false);
      if (read.error) return read;
      const cards = reminderCardsReader(sb, familyId, {
        onError: (error) => console.error('[briefing] autopilot reminder cards read failed', error),
      });
      return { data: await visibleReminders(read.data ?? [], { role, memberId: selfMember?.id ?? null }, cards), error: null };
    },
  });

  // On today's date: a timed row on the family's day, an all-day row on its
  // own date (the UTC date it is stored on); all-day rows first.
  const kitchenProjection = useMemo(() => {
    try { return {data:kitchenToday(eventsLoading||eventsStale||eventsError?[]:rawEvents,today,familyClock.timeZone),error:false}; }
    catch { return {data:[],error:true}; }
  }, [rawEvents,today,familyClock,eventsLoading,eventsStale,eventsError]);
  const todayEvents=kitchenProjection.data;
  const urgentReminders = useMemo(() => {
    const list = (rawReminders ?? []) as ReminderRow[];
    return list.filter(r => { const d = r.remind_at ? familyClock.dayKeyOf(r.remind_at) : ''; return d !== '' && d <= today; }).slice(0, 6);
  }, [rawReminders, today, familyClock]);
  const kitchenError = eventsError || remindersError || kitchenProjection.error;
  const refreshKitchen = () => { void refreshEvents(); void refreshReminders(); };

  const fmtTime = (iso: string) => format.fmtTime(iso);

  const TABS: { id: TabType; label: string; icon: React.ReactNode }[] = [
    { id: 'morning', label: tr('briefingView.morningTab'),      icon: <Sun className="h-4 w-4" /> },
    { id: 'evening', label: tr('briefingView.eveningTab'),      icon: <Moon className="h-4 w-4" /> },
    { id: 'weekly',  label: tr('briefingView.weeklyTab'),    icon: <CalendarDays className="h-4 w-4" /> },
    { id: 'kitchen', label: tr('briefingView.kitchenTab'), icon: <Tv2 className="h-4 w-4" /> },
  ];

  // Kitchen mode renders fullscreen
  if (tab === 'kitchen') {
    // The error replaces the display, Exit button included, so it carries its own way back.
    if (kitchenError || eventsStale && !eventsLoading) return (
      <div className="space-y-4">
        <ErrorState message={tr('briefingModule.couldNotLoadKitchenMode')} onRetry={refreshKitchen} />
        <Button variant="outline" size="sm" onClick={() => setTab('morning')} className="border-border hover:bg-elevated text-fg/80 gap-1.5">
          <X className="h-4 w-4" aria-hidden /> {tr('briefing.exitKitchenMode')}
        </Button>
      </div>
    );
    if(eventsLoading)return <SkeletonList />;
    return (
      <KitchenMode
        onExit={() => setTab('morning')}
        todayEvents={todayEvents}
        members={members}
        urgentReminders={urgentReminders}
        now={now}
      />
    );
  }

  const greetingEmoji = tab === 'morning' ? '☀️' : tab === 'evening' ? '🌙' : '📅';

  return (
    <div className="space-y-6">
      {preview && (
        <p role="status" className="rounded-xl border border-border bg-surface/40 px-4 py-3 text-sm text-muted">{tr('featurePreview.notOnThisPlan')}</p>
      )}
      {/* Page header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-fg flex items-center gap-2">
            <Sparkles className="h-6 w-6 text-violet-400" /> {tr('briefing.aiDailyBriefing')}
          </h1>
          <p className="text-muted text-sm mt-1">{tr('briefing.yourFamilyAposSChiefOf')}</p>
        </div>
        {currentBriefing && (
          <div className="flex items-center gap-3">
            {generatedAt && (
              <span className="text-xs text-muted">{tr('briefing.generated')} {fmtTime(generatedAt)}</span>
            )}
            <Button variant="outline" size="sm"
              onClick={() => generate(tab as Exclude<TabType, 'kitchen'>)}
              disabled={loading}
              className="border-border hover:bg-elevated text-fg/80 gap-1.5">
              <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} /> {tr('briefing.refresh')}
            </Button>
          </div>
        )}
      </div>

      {/* Tab bar */}
      <div className="flex gap-1 bg-surface/50 rounded-xl p-1 border border-border w-fit flex-wrap">
        {TABS.map(t => (
          <button key={t.id} onClick={() => setTab(t.id)}
            className={cn(
              'flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-all whitespace-nowrap',
              tab === t.id ? 'bg-violet-600 text-white shadow-lg' : 'text-muted hover:text-white hover:bg-surface/50',
            )}>
            {t.icon}{t.label}
          </button>
        ))}
      </div>

      {/* Error */}
      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/5 px-4 py-3 text-sm text-rose-300">{error}</div>
      )}

      {/* Content area */}
      {!currentBriefing ? (
        <GenerateCTA onGenerate={() => generate(tab as Exclude<TabType, 'kitchen'>)} loading={loading} type={tab} />
      ) : (
        <div>
          {/* Greeting banner */}
          <div className="rounded-2xl bg-gradient-to-r from-violet-900/60 to-indigo-900/60 border border-violet-500/20 p-6 mb-6">
            <div className="flex items-start justify-between">
              <div>
                <div className="text-2xl font-bold text-fg mb-1">{greetingEmoji} {currentBriefing.greeting}</div>
                <div className="text-fg/80 text-sm">{currentBriefing.subtitle}</div>
              </div>
              <LayoutGrid className="h-8 w-8 text-violet-400/30 flex-shrink-0 mt-1" />
            </div>
          </div>

          {/* What needs a decision comes first: it is the part of the brief
              that unblocks work, and it is read from the approval and run
              rows — the route sends it only when there is something. */}
          {decisions && decisions.items.length > 0 && <div className="mb-6"><DecisionsSection decisions={decisions} /></div>}

          {/* Cross-domain concierge: "What does my family need to do today?" */}
          {digest && <div className="mb-6"><NeedsAttention digest={digest} /></div>}

          {/* The overnight recap belongs to the morning too — "since yesterday"
              read at 7am is what changed while the family slept, which is the
              whole point of the brief. It used to render only under Evening,
              and the tab defaults to Morning, so a parent who opened the brief
              to start the day saw none of what Bubaly had done. */}
          {tab === 'morning' && recap && <div className="mb-6">{recap}</div>}
          {tab === 'morning' && <MorningContent data={currentBriefing} relationships={relationships} />}
          {tab === 'evening' && <EveningContent data={currentBriefing} recap={recap} />}
          {tab === 'weekly'  && <WeeklyContent  data={currentBriefing} />}

          {/* Last, and deliberately: the quiet notifications are the part you
              are allowed to skim past. The weekly tab does not fold them — its
              window is a different one. */}
          {tab !== 'weekly' && (alsoToday.length > 0 || alsoTodayUnavailable) && (
            <div className="mt-6"><AlsoToday items={alsoToday} unavailable={alsoTodayUnavailable} /></div>
          )}
        </div>
      )}
    </div>
  );
}
