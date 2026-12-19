'use client';

import { useState } from 'react';
import { Search, Phone, MessageSquare, ChevronDown, ChevronUp, Play } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { TRUST_LABEL_KEYS, TRUST_COLORS, TRUST_ICONS, type TrustLevel } from '@/lib/guardian/trust';
import { ROUTING_MODE_LABEL_KEYS, type RoutingMode } from '@/lib/guardian/pipeline';
import { SCAM_TYPE_LABEL_KEYS } from '@/lib/guardian/scam';
import { formatPhone } from '@/lib/guardian/phone';
import { useTranslations } from '@/components/i18n/locale-provider';
import { useFamilyClock, useFormat } from '@/components/i18n/use-format';
import { safeWebLink } from '@/lib/utils/safe-link';

type Communication = {
  id: string;
  comm_type: string;
  direction: string;
  from_number: string | null;
  to_number: string | null;
  from_name: string | null;
  body: string | null;
  summary: string | null;
  sentiment: string | null;
  trust_level_at_time: TrustLevel | null;
  routing_mode_used: RoutingMode | null;
  ai_decision_reason: string | null;
  scam_detected: boolean;
  scam_type: string | null;
  scam_confidence: number | null;
  call_duration_secs: number | null;
  call_recording_url: string | null;
  status: string;
  started_at: string;
  ended_at: string | null;
};

const COMM_ICONS: Record<string, string> = {
  call_inbound: '📞',
  call_outbound: '📲',
  sms_inbound: '💬',
  sms_outbound: '📤',
  whatsapp_inbound: '💚',
  whatsapp_outbound: '📗',
  email_inbound: '📧',
};

const COMM_LABELS: Record<string, string> = {
  call_inbound: 'Inbound Call',
  call_outbound: 'Outbound Call',
  sms_inbound: 'Inbound Text',
  sms_outbound: 'Outbound Text',
  whatsapp_inbound: 'WhatsApp',
  email_inbound: 'Email',
};

function formatDuration(secs: number): string {
  if (secs < 60) return `${secs}s`;
  return `${Math.floor(secs / 60)}m ${secs % 60}s`;
}

export function CallHistory({ communications }: { communications: Communication[] }) {
  const t = useTranslations();
  // The date follows the reader, not the browser: toLocaleDateString() with no
  // argument takes whatever the machine reports (I18N-002).
  const { fmtDate } = useFormat();
  // The day a row is filed under is the family's day, the same clock its time
  // is printed on. `toDateString()` answered with the device's day, so a late
  // call could sit under the wrong date next to a time from the next one.
  const { dayKeyOf } = useFamilyClock();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'all' | 'calls' | 'sms' | 'scams' | 'blocked'>('all');
  const [expanded, setExpanded] = useState<string | null>(null);

  const filtered = communications.filter((c) => {
    const q = search.toLowerCase();
    if (q) {
      const hay = [c.from_name, c.from_number, c.summary, c.body].join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    if (filter === 'calls' && !c.comm_type.startsWith('call')) return false;
    if (filter === 'sms' && !c.comm_type.startsWith('sms')) return false;
    if (filter === 'scams' && !c.scam_detected) return false;
    if (filter === 'blocked' && c.status !== 'blocked') return false;
    return true;
  });

  // Group by the family's day
  const groups: Map<string, Communication[]> = new Map();
  for (const comm of filtered) {
    const day = dayKeyOf(comm.started_at);
    if (!groups.has(day)) groups.set(day, []);
    groups.get(day)!.push(comm);
  }

  return (
    <div className="space-y-4">
      {/* Filters */}
      <div className="flex flex-col gap-3 sm:flex-row">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
          <input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder={t('callHistory.searchHistory')}
            className="h-10 w-full rounded-xl border border-border bg-bg pl-9 pr-3 text-sm"
          />
        </div>
        <div className="flex flex-wrap gap-1.5">
          {(['all', 'calls', 'sms', 'scams', 'blocked'] as const).map((f) => (
            <button
              key={f}
              onClick={() => setFilter(f)}
              className={cn(
                'rounded-xl border px-3 py-2 text-xs font-medium capitalize transition',
                filter === f ? 'border-brand bg-brand/10 text-brand-text' : 'border-border text-muted hover:border-brand/40',
              )}
            >
              {f}
            </button>
          ))}
        </div>
      </div>

      {/* Grouped list */}
      {/* Two different facts, and they were told as one. An empty log said "no
          communications match your filters", which invites the reader to clear a
          filter that is not the problem — and on a failed read (now caught by the
          page) it invited them to clear a filter instead of retrying. */}
      {groups.size === 0 ? (
        <div className="rounded-2xl border border-border bg-surface/40 py-12 text-center text-sm text-muted">
          {communications.length === 0
            ? t('callHistory.noCallsOrMessagesYet')
            : t('callHistory.noCommunicationsMatchYourFilter')}
        </div>
      ) : (
        Array.from(groups.entries()).map(([day, comms]) => (
          <div key={day} className="rounded-2xl border border-border bg-surface/40 overflow-hidden">
            <div className="border-b border-border bg-surface/60 px-4 py-2">
              <p className="text-xs font-semibold text-muted uppercase tracking-wide">
                {fmtDate(comms[0].started_at, 'EEEE, MMMM d')}
              </p>
            </div>
            <div className="divide-y divide-border">
              {comms.map((comm) => (
                <div key={comm.id}>
                  <button
                    className="flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-surface/60 transition"
                    onClick={() => setExpanded(expanded === comm.id ? null : comm.id)}
                  >
                    <div className="mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-full bg-elevated text-base">
                      {comm.scam_detected ? '🚫' : COMM_ICONS[comm.comm_type] ?? '📱'}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-medium truncate">
                          {comm.from_name ?? formatPhone(comm.from_number)}
                        </span>
                        {comm.trust_level_at_time && (
                          <span className={cn('text-xs shrink-0', TRUST_COLORS[comm.trust_level_at_time])}>
                            {TRUST_ICONS[comm.trust_level_at_time]}
                          </span>
                        )}
                        {comm.scam_detected && (
                          <span className="rounded-full bg-red-500/10 px-1.5 py-0.5 text-[10px] font-bold text-red-400 shrink-0">
                            SCAM {comm.scam_confidence}%
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-muted mt-0.5 line-clamp-1">
                        {comm.summary ?? comm.body ?? COMM_LABELS[comm.comm_type] ?? 'Communication'}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="text-[11px] text-muted">
                        {fmtDate(comm.started_at, 'hh:mm a')}
                      </p>
                      {comm.call_duration_secs != null && (
                        <p className="text-[10px] text-muted">{formatDuration(comm.call_duration_secs)}</p>
                      )}
                      {expanded === comm.id ? <ChevronUp className="ml-auto h-4 w-4 text-muted" /> : <ChevronDown className="ml-auto h-4 w-4 text-muted" />}
                    </div>
                  </button>

                  {/* Expanded detail */}
                  {expanded === comm.id && (
                    <div className="border-t border-border bg-elevated/50 px-4 py-3 space-y-2.5">
                      <DetailRow label={t('callHistory.type')} value={COMM_LABELS[comm.comm_type] ?? comm.comm_type} />
                      {comm.trust_level_at_time && (
                        <DetailRow label={t('callHistory.trust')} value={`${TRUST_ICONS[comm.trust_level_at_time]} ${t(TRUST_LABEL_KEYS[comm.trust_level_at_time])}`} />
                      )}
                      {comm.routing_mode_used && (
                        <DetailRow label={t('callHistory.handling')} value={t(ROUTING_MODE_LABEL_KEYS[comm.routing_mode_used])} />
                      )}
                      {comm.ai_decision_reason && (
                        <DetailRow label={t('callHistory.aiReasoning')} value={comm.ai_decision_reason} />
                      )}
                      {comm.scam_detected && (
                        <DetailRow
                          label={t('callHistory.scamType')}
                          value={t('guardian.scamTypeWithConfidence', {
                            type: SCAM_TYPE_LABEL_KEYS[comm.scam_type ?? ''] ? t(SCAM_TYPE_LABEL_KEYS[comm.scam_type ?? '']) : (comm.scam_type ?? ''),
                            confidence: comm.scam_confidence ?? 0,
                          })}
                          danger
                        />
                      )}
                      {comm.summary && <DetailRow label={t('callHistory.summary')} value={comm.summary} />}
                      {comm.body && !comm.summary && (
                        <div>
                          <p className="text-[10px] font-semibold uppercase tracking-wide text-muted mb-1">{t('callHistory.message')}</p>
                          <p className="text-xs text-fg bg-surface rounded-lg p-2">{comm.body}</p>
                        </div>
                      )}
                      {/* Only a web link becomes a link: anything else drew a
                          "Play Recording" with no href, a control that did nothing. */}
                      {safeWebLink(comm.call_recording_url) && (
                        <a
                          href={safeWebLink(comm.call_recording_url) ?? undefined}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-center gap-2 rounded-lg bg-brand/10 px-3 py-2 text-xs font-medium text-brand-text hover:bg-brand/20 transition w-fit"
                        >
                          <Play className="h-3.5 w-3.5" />{' '}{t('callHistory.playRecording')}</a>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        ))
      )}
    </div>
  );
}

function DetailRow({ label, value, danger = false }: { label: string; value: string; danger?: boolean }) {
  return (
    <div className="flex gap-2">
      <span className="text-[10px] font-semibold uppercase tracking-wide text-muted w-20 shrink-0 pt-0.5">{label}</span>
      <span className={cn('text-xs', danger ? 'text-red-400' : 'text-fg')}>{value}</span>
    </div>
  );
}
