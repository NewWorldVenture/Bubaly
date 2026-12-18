'use client';

import { useState } from 'react';
import type { GuardianContext } from '@/lib/database.types';
import { useRouter } from 'next/navigation';
import { Shield, Phone, MessageSquare, AlertTriangle, CheckCircle, Clock, TrendingUp, Users, Zap, Sparkles } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { TRUST_LABEL_KEYS, TRUST_COLORS, TRUST_ICONS } from '@/lib/guardian/trust';
import { ROUTING_MODE_LABEL_KEYS } from '@/lib/guardian/pipeline';
import { formatPhone } from '@/lib/guardian/phone';
import { updateContextAction, reviewSuggestionAction, acknowledgeEscalationAction, generateGuardianSuggestionsAction } from '@/app/(app)/guardian/actions';
import { useToast } from '@/components/ui/toast';
import type { TrustLevel } from '@/lib/guardian/trust';
import type { RoutingMode } from '@/lib/guardian/pipeline';
import { useTranslations } from '@/components/i18n/locale-provider';
import { useFamilyClock, useFormat } from '@/components/i18n/use-format';

type Communication = {
  id: string;
  comm_type: string;
  from_number: string | null;
  from_name: string | null;
  summary: string | null;
  body: string | null;
  trust_level_at_time: TrustLevel | null;
  routing_mode_used: RoutingMode | null;
  scam_detected: boolean;
  scam_type: string | null;
  status: string;
  started_at: string;
};

type Suggestion = {
  id: string;
  suggestion_type: string;
  title: string;
  reasoning: string;
  proposed_trust_level: TrustLevel | null;
};

type Escalation = {
  id: string;
  escalation_type: string;
  severity: string;
  description: string;
  caller_number: string | null;
  acknowledged_at: string | null;
  escalated_at: string;
  /** Who was actually reached by SMS or call. Empty: nobody's phone rang. */
  notified_member_ids?: string[] | null;
};

type MemberProfile = {
  id: string;
  member_id: string;
  current_context: string;
  ai_persona_name: string;
  guardian_phone: string | null;
};

type Props = {
  recentComms: Communication[];
  suggestions: Suggestion[];
  escalations: Escalation[];
  memberProfiles: MemberProfile[];
  // `null` means the count could not be read — NOT zero. The page renders a
  // PartialReadBanner saying which read failed, and the tile shows an em dash
  // rather than a number nobody counted. "0 scams stopped" is a safety claim.
  stats: {
    totalCalls: number | null;
    blockedToday: number | null;
    scamsBlocked: number | null;
    screened: number | null;
  };
  isTwilioConfigured: boolean;
};

const COMM_ICONS: Record<string, string> = {
  call_inbound: '📞',
  call_outbound: '📲',
  sms_inbound: '💬',
  sms_outbound: '📤',
  whatsapp_inbound: '💚',
  email_inbound: '📧',
};

// Labels are catalogue keys, rendered with the viewer's t() (I18N-002).
const CONTEXT_OPTIONS: { value: GuardianContext; labelKey: string; icon: string }[] = [
  { value: 'normal', labelKey: 'guardianDashboard.contextNormal', icon: '🟢' },
  { value: 'driving', labelKey: 'guardianDashboard.contextDriving', icon: '🚗' },
  { value: 'meeting', labelKey: 'guardianDashboard.contextMeeting', icon: '💼' },
  { value: 'sleeping', labelKey: 'guardianDashboard.contextSleeping', icon: '😴' },
  { value: 'vacation', labelKey: 'guardianDashboard.contextVacation', icon: '🌴' },
  { value: 'do_not_disturb', labelKey: 'guardianDashboard.contextDoNotDisturb', icon: '🔕' },
];

export function GuardianDashboard({ recentComms, suggestions, escalations, memberProfiles, stats, isTwilioConfigured }: Props) {
  const t = useTranslations();
  // The date follows the reader, not the browser: toLocaleDateString() with no
  // argument takes whatever the machine reports (I18N-002).
  const { fmtDate } = useFormat();
  const router = useRouter();
  const { success: toastSuccess, error: toastError } = useToast();
  const [contextLoading, setContextLoading] = useState<string | null>(null);
  const [suggestionLoading, setSuggestionLoading] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);

  // Each of these awaits a server action, and a server action can REJECT — a
  // dropped connection, or a throw on the server — instead of returning
  // { ok: false }. Without a catch the reset below the await never ran: the
  // scan spun forever, a context row or suggestion stayed locked, and nothing
  // was said.
  const failed = (err: unknown) => {
    console.error('[guardian-dashboard] action failed', err);
    toastError(t('globalError.somethingWentWrong'));
  };

  async function handleScan() {
    setScanning(true);
    try {
      const res = await generateGuardianSuggestionsAction();
      if (res.ok) {
        const n = res.data?.created ?? 0;
        toastSuccess(n > 1 ? t('guardianDashboard.foundNewSuggestionsMany', { count: n }) : n === 1 ? t('guardianDashboard.foundNewSuggestionOne', { count: n }) : t('guardianDashboard.allCaughtUpNoSuggestions'));
        if (n > 0) router.refresh();
      } else {
        toastError(res.error);
      }
    } catch (err) {
      failed(err);
    } finally {
      setScanning(false);
    }
  }

  async function handleContextChange(memberId: string, context: GuardianContext) {
    setContextLoading(memberId);
    try {
      const res = await updateContextAction(memberId, context);
      if (res.ok) {
        const option = CONTEXT_OPTIONS.find(c => c.value === context);
        toastSuccess(t('guardianDashboard.statusUpdatedTo', { status: option ? t(option.labelKey) : context }));
        router.refresh();
      }
      else toastError(res.error);
    } catch (err) {
      failed(err);
    } finally {
      setContextLoading(null);
    }
  }

  async function handleSuggestion(id: string, decision: 'approved' | 'dismissed') {
    setSuggestionLoading(id);
    try {
      const res = await reviewSuggestionAction(id, decision);
      if (res.ok) { toastSuccess(decision === 'approved' ? 'Applied!' : 'Dismissed'); router.refresh(); }
      else toastError(res.error);
    } catch (err) {
      failed(err);
    } finally {
      setSuggestionLoading(null);
    }
  }

  async function handleAcknowledge(id: string) {
    try {
      const res = await acknowledgeEscalationAction(id);
      if (res.ok) { toastSuccess(t('guardianDashboard.escalationAcknowledged')); router.refresh(); }
      else toastError(res.error);
    } catch (err) {
      failed(err);
    }
  }

  const unacknowledgedEscalations = escalations.filter(e => !e.acknowledged_at);
  const pendingSuggestions = suggestions;

  return (
    <div className="space-y-6">
      {/* Setup banner — only shown when Twilio not configured */}
      {!isTwilioConfigured && (
        <div className="rounded-2xl border border-amber-500/30 bg-amber-500/5 p-4 flex items-start gap-3">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-500" />
          <div>
            <p className="font-semibold text-amber-500">{t('guardianDashboard.twilioNotConfigured')}</p>
            <p className="text-sm text-muted mt-0.5">
              Add <code className="rounded bg-surface px-1 text-xs">TWILIO_ACCOUNT_SID</code>,{' '}
              <code className="rounded bg-surface px-1 text-xs">TWILIO_AUTH_TOKEN</code>{t('guardianDashboard.and')}{' '}
              <code className="rounded bg-surface px-1 text-xs">TWILIO_PHONE_NUMBER</code> {t('guardianDashboard.toEnableCallScreeningTheTrust')}
            </p>
          </div>
        </div>
      )}

      {/* Unacknowledged escalations — always top */}
      {unacknowledgedEscalations.length > 0 && (
        <div className="space-y-2">
          {unacknowledgedEscalations.map((esc) => (
            <div key={esc.id} className="flex items-start gap-3 rounded-2xl border border-red-500/40 bg-red-500/10 p-4">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-red-500" />
              <div className="flex-1 min-w-0">
                <p className="font-semibold text-red-400">
                  {esc.severity === 'critical' ? '🚨' : '⚠️'} Emergency Alert
                </p>
                <p className="text-sm text-muted mt-0.5">{esc.description}</p>
                <p className="text-xs text-muted mt-1">
                  From {formatPhone(esc.caller_number)} · {fmtDate(esc.escalated_at, 'pp')}
                </p>
                {/* An escalation the server could not deliver by phone (no manager
                    number on file, telephony down) is still recorded; say so, so
                    the in-app banner is not mistaken for a text that arrived. */}
                {(esc.notified_member_ids ?? []).length === 0 && (
                  <p className="text-xs font-medium text-red-400 mt-1">{t('guardianDashboard.noManagerReachedByPhone')}</p>
                )}
              </div>
              <button
                onClick={() => handleAcknowledge(esc.id)}
                className="shrink-0 rounded-lg bg-red-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-600 transition"
              >{t('guardianDashboard.acknowledge')}</button>
            </div>
          ))}
        </div>
      )}

      {/* Stats row */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          { label: t('guardianDashboard.statCallsToday'), value: stats.totalCalls, icon: Phone, color: 'text-blue-400' },
          { label: t('guardianDashboard.statBlocked'), value: stats.blockedToday, icon: Shield, color: 'text-red-400' },
          { label: t('guardianDashboard.statScamsStopped'), value: stats.scamsBlocked, icon: AlertTriangle, color: 'text-orange-400' },
          { label: t('guardianDashboard.statAiScreened'), value: stats.screened, icon: Zap, color: 'text-purple-400' },
        ].map((s) => (
          <div key={s.label} className="rounded-2xl border border-border bg-surface/40 p-4">
            <s.icon className={cn('mb-2 h-5 w-5', s.color)} />
            <p className="text-2xl font-bold">{s.value ?? '—'}</p>
            <p className="text-xs text-muted mt-0.5">{s.label}</p>
          </div>
        ))}
      </div>

      {/* Context switcher per member */}
      {memberProfiles.length > 0 && (
        <div className="rounded-2xl border border-border bg-surface/40 p-4 space-y-3">
          <h3 className="text-sm font-semibold text-muted uppercase tracking-wide">{t('guardianDashboard.yourStatus')}</h3>
          {memberProfiles.map((profile) => (
            <div key={profile.id} className="space-y-2">
              <p className="text-sm font-medium">{t('guardianDashboard.personaStatus', { name: profile.ai_persona_name })}</p>
              <div className="flex flex-wrap gap-2">
                {CONTEXT_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    onClick={() => handleContextChange(profile.member_id, opt.value)}
                    disabled={contextLoading === profile.member_id}
                    className={cn(
                      'flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition',
                      profile.current_context === opt.value
                        ? 'border-brand bg-brand/10 text-brand-text'
                        : 'border-border text-muted hover:border-brand/40',
                    )}
                  >
                    <span>{opt.icon}</span>
                    {t(opt.labelKey)}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* AI Suggestions — Adaptive AI Learning */}
      <div className="rounded-2xl border border-purple-500/30 bg-purple-500/5 p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <TrendingUp className="h-4 w-4 text-purple-400" />
            <h3 className="text-sm font-semibold text-purple-300">{t('guardianDashboard.bubalySuggestions')}</h3>
          </div>
          <button
            onClick={handleScan}
            disabled={scanning}
            className="flex items-center gap-1.5 rounded-lg bg-purple-500/15 px-2.5 py-1.5 text-xs font-semibold text-purple-300 hover:bg-purple-500/25 transition disabled:opacity-50"
          >
            <Sparkles className={cn('h-3.5 w-3.5', scanning && 'animate-pulse')} />
            {scanning ? 'Scanning…' : 'Scan for tips'}
          </button>
        </div>
        <p className="text-xs text-muted">{t('guardianDashboard.bubalyLearnsFromYourCall')}</p>
        {pendingSuggestions.length === 0 ? (
          <p className="rounded-xl border border-border bg-elevated px-3 py-4 text-center text-xs text-muted">
            {t('guardianDashboard.noSuggestionsRightNowTap')} <span className="font-medium text-purple-300">{t('guardianDashboard.scanForTips')}</span> {t('guardianDashboard.toCheckYourRecentActivity')}
          </p>
        ) : (
          <div className="space-y-2">
            {pendingSuggestions.map((s) => (
              <div key={s.id} className="rounded-xl border border-border bg-elevated p-3 flex items-start gap-3">
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium">{s.title}</p>
                  <p className="text-xs text-muted mt-0.5 line-clamp-2">{s.reasoning}</p>
                  {s.proposed_trust_level && (
                    <span className={cn('mt-1 inline-block text-xs font-semibold', TRUST_COLORS[s.proposed_trust_level])}>
                      → {t(TRUST_LABEL_KEYS[s.proposed_trust_level])}
                    </span>
                  )}
                </div>
                <div className="flex gap-1.5 shrink-0">
                  <button
                    onClick={() => handleSuggestion(s.id, 'approved')}
                    disabled={suggestionLoading === s.id}
                    className="rounded-lg bg-brand/10 px-2.5 py-1.5 text-xs font-semibold text-brand-text hover:bg-brand/20 transition disabled:opacity-50"
                  >{t('guardianDashboard.apply')}</button>
                  <button
                    onClick={() => handleSuggestion(s.id, 'dismissed')}
                    disabled={suggestionLoading === s.id}
                    className="rounded-lg bg-surface px-2.5 py-1.5 text-xs font-medium text-muted hover:text-fg transition disabled:opacity-50"
                  >{t('guardianDashboard.skip')}</button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Recent communications feed */}
      <div className="rounded-2xl border border-border bg-surface/40">
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <h3 className="text-sm font-semibold">{t('guardianDashboard.recentCommunications')}</h3>
          <a href="/guardian/history" className="text-xs text-brand-text hover:underline">{t('guardianDashboard.viewAll')}</a>
        </div>
        {recentComms.length === 0 ? (
          <div className="px-4 py-8 text-center text-sm text-muted">
            <Shield className="mx-auto mb-2 h-8 w-8 opacity-30" />
            {t('guardianDashboard.noCommunicationsYetBubalyIsStanding')}
          </div>
        ) : (
          <div className="divide-y divide-border">
            {recentComms.map((comm) => (
              <CommRow key={comm.id} comm={comm} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function CommRow({ comm }: { comm: Communication }) {
  const t = useTranslations();
  // The date follows the reader, not the browser: toLocaleDateString() with no
  // argument takes whatever the machine reports (I18N-002).
  const { fmtDate } = useFormat();
  // "Today" is the family's day, the zone fmtDate prints in (TIME-003). The
  // device's toDateString() put a call from early in the family's day under a
  // date, and one from the family's yesterday under a bare time.
  const { todayKey, dayKeyOf } = useFamilyClock();
  const icon = COMM_ICONS[comm.comm_type] ?? '📱';
  const time = new Date(comm.started_at);
  const isToday = todayKey() === dayKeyOf(time);
  const timeStr = isToday ? fmtDate(time, 'hh:mm a') : fmtDate(time, 'P');

  return (
    <div className="flex items-start gap-3 px-4 py-3 hover:bg-surface/60 transition">
      <div className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-full bg-elevated text-base">
        {comm.scam_detected ? '🚫' : icon}
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium truncate">
            {comm.from_name ?? formatPhone(comm.from_number)}
          </span>
          {comm.trust_level_at_time && (
            <span className={cn('text-xs', TRUST_COLORS[comm.trust_level_at_time])}>
              {TRUST_ICONS[comm.trust_level_at_time]}
            </span>
          )}
          {comm.scam_detected && (
            <span className="rounded-full bg-red-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-red-400">{t('guardian.scamBadge')}</span>
          )}
        </div>
        <p className="text-xs text-muted mt-0.5 line-clamp-1">
          {comm.summary ?? comm.body ?? (comm.routing_mode_used ? t(ROUTING_MODE_LABEL_KEYS[comm.routing_mode_used]) : t('guardian.handled'))}
        </p>
      </div>
      <div className="shrink-0 text-right">
        <p className="text-[11px] text-muted">{timeStr}</p>
        <StatusBadge status={comm.status} />
      </div>
    </div>
  );
}

function StatusBadge({ status }: { status: string }) {
  const t = useTranslations();
  const config: Record<string, { label: string; cls: string }> = {
    received: { label: t('guardianDashboard.callStatusReceived'), cls: 'text-muted' },
    screening: { label: t('guardianDashboard.callStatusScreening'), cls: 'text-purple-400' },
    handled: { label: t('guardianDashboard.callStatusHandled'), cls: 'text-emerald-400' },
    escalated: { label: t('guardianDashboard.callStatusEscalated'), cls: 'text-red-400' },
    blocked: { label: t('guardianDashboard.callStatusBlocked'), cls: 'text-red-400' },
    missed: { label: t('guardianDashboard.callStatusMissed'), cls: 'text-amber-400' },
  };
  const c = config[status] ?? { label: status, cls: 'text-muted' };
  return <span className={cn('text-[10px] font-semibold', c.cls)}>{c.label}</span>;
}
