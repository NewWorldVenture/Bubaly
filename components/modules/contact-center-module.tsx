'use client';

// The Family Operations Center (Family+). Shows the family's central contact
// identity — a dedicated @bubaly.com address + phone number — the AI concierge
// controls, and the unified inbox that every inbound call / text / email routes
// into. Assign controls are parent-only (server-enforced too).

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import {
  Headset, Mail, Phone, Bot, Mail as MailIcon, MessageSquare, Voicemail,
  Check, Loader2, ArrowRight, Inbox, ShieldCheck, Archive, Circle,
} from 'lucide-react';
import type { Tables } from '@/lib/database.types';
import type { InboxRow } from '@/app/(app)/dashboard/contact-center/page';
import type { SmsReplyStatus } from '@/lib/contact-center/sms-reply-status';
import { buildBubalyAddress, isValidEmailLocal, BUBALY_DOMAIN } from '@/lib/contact-center/address';
import { formatPhone } from '@/lib/contact-center/phone';
import { intentMeta } from '@/lib/contact-center/routing';
import {
  assignEmailAction, provisionNumberAction, updateConciergeAction, setMessageStatusAction,
} from '@/app/(app)/dashboard/contact-center/actions';
import { cn } from '@/lib/utils/cn';
import { useTranslations } from '@/components/i18n/locale-provider';
import { useFormat } from '@/components/i18n/use-format';

type Channel = Tables<'family_contact_channels'> | null;

const CHANNEL_ICON: Record<string, typeof MailIcon> = { email: MailIcon, sms: MessageSquare, voice: Voicemail };
const SMS_REPLY_COPY = {
  prepared: ['contactSmsReply.prepared', 'contactSmsReply.preparedDetail'],
  confirmation_unknown: ['contactSmsReply.confirmationUnknown', 'contactSmsReply.confirmationUnknownDetail'],
  suppressed: ['contactSmsReply.suppressed', 'contactSmsReply.suppressedDetail'],
  legacy_unknown: ['contactSmsReply.legacyUnknown', 'contactSmsReply.legacyUnknownDetail'],
  unavailable: ['contactSmsReply.unavailable', 'contactSmsReply.unavailableDetail'],
  provider_queued: ['contactSmsReply.providerQueued', 'contactSmsReply.providerQueuedDetail'],
  sending: ['contactSmsReply.sending', 'contactSmsReply.sendingDetail'],
  sent: ['contactSmsReply.sent', 'contactSmsReply.sentDetail'],
  delivered: ['contactSmsReply.delivered', 'contactSmsReply.deliveredDetail'],
  undelivered: ['contactSmsReply.undelivered', 'contactSmsReply.undeliveredDetail'],
  failed: ['contactSmsReply.failed', 'contactSmsReply.failedDetail'],
} as const;

// What the address field keeps while a parent types. `normalizeEmailLocal` is
// the finished address's rule and trims a trailing '.', '-' or '_' — run on
// every keystroke, that ate the separator the moment it was typed, so
// "smith-family" (the field's own example) could only ever be "smithfamily".
// Here a trailing separator stays until the next letter; the Assign button
// stays disabled while the name ends on one, and the action normalises again.
function normalizeTypedEmailLocal(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '')
    .replace(/([._-])[._-]+/g, '$1')
    .replace(/^[._-]+/, '')
    .slice(0, 30);
}

export function ContactCenterModule({ channel, messages, smsReplyStatuses = {}, suggestedLocal, twilioReady, canManage, canFile = false }: {
  channel: Channel; messages: InboxRow[]; suggestedLocal: string; twilioReady: boolean; canManage: boolean;
  smsReplyStatuses?: Record<string, SmsReplyStatus>;
  /** A parent or adult: the only members who may mark a message read or archive it (the action refuses anyone else). */
  canFile?: boolean;
}) {
  const tr = useTranslations();
  // One time-ago, and it follows the reader. The ladder this replaced ended in a
  // bare toLocaleDateString(), which follows the BROWSER's locale rather than the
  // family's Bubaly choice — a defect the 'en-US' scan could not see.
  const { fmtTimeAgo } = useFormat();
  const fmtTimeAgo7 = (iso: string) => fmtTimeAgo(iso, { absoluteAfterDays: 7, absoluteWithYear: true });
  const t = useTranslations();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const [local, setLocal] = useState(channel?.email_local ?? suggestedLocal);
  const [greeting, setGreeting] = useState(channel?.ai_greeting ?? '');
  const [forwardTo, setForwardTo] = useState(channel?.forward_to_phone ?? '');
  const [areaCode, setAreaCode] = useState('');

  const email = channel?.email_local ? buildBubalyAddress(channel.email_local) : null;
  const phone = channel?.phone_number ?? null;
  const conciergeOn = channel?.ai_concierge_enabled !== false;

  function run(fn: () => Promise<{ ok: boolean; error?: string }>) {
    setErr(null);
    start(async () => {
      const res = await fn();
      if (!res.ok) { setErr(res.error ?? 'Something went wrong.'); return; }
      router.refresh();
    });
  }

  return (
    <div className="module-page space-y-5">
      <header className="flex items-start gap-3">
        <div className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-brand/15 text-brand-text"><Headset className="h-6 w-6" /></div>
        <div>
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{t('contactCenter.operationsCenter')}</h1>
          <p className="mt-1 text-sm text-muted">{tr('contactCenterModule.yourFamilySOneAddress')}</p>
        </div>
      </header>

      {err && <p role="alert" className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">{err}</p>}

      {/* Identity cards */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Email */}
        <div className="rounded-2xl border border-border bg-surface/40 p-5">
          <div className="mb-3 flex items-center gap-2"><Mail className="h-4 w-4 text-brand-text" /><h2 className="text-sm font-bold">{t('contactCenter.familyEmailAddress')}</h2></div>
          {email ? (
            <p className="text-lg font-semibold tracking-tight">{email}</p>
          ) : (
            <p className="text-sm text-muted">{t('contactCenter.notAssignedYet')}</p>
          )}
          {canManage && (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <div className="flex min-w-0 flex-1 items-center rounded-lg border border-border bg-bg px-2 focus-within:ring-2 focus-within:ring-brand focus-within:ring-offset-2 focus-within:ring-offset-bg">
                <input
                  value={local}
                  onChange={(e) => setLocal(normalizeTypedEmailLocal(e.target.value))}
                  placeholder="smith-family"
                  aria-label={t('contactCenter.emailAddressName')}
                  className="h-9 min-w-0 flex-1 bg-transparent text-sm outline-none"
                />
                <span className="shrink-0 text-sm text-muted">@{BUBALY_DOMAIN}</span>
              </div>
              <button
                type="button" disabled={pending || !isValidEmailLocal(local) || local === channel?.email_local}
                onClick={() => run(() => assignEmailAction(local))}
                className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3 py-2 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-50">
                {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                {email ? 'Update' : 'Assign'}
              </button>
            </div>
          )}
        </div>

        {/* Phone */}
        <div className="rounded-2xl border border-border bg-surface/40 p-5">
          <div className="mb-3 flex items-center gap-2"><Phone className="h-4 w-4 text-brand-text" /><h2 className="text-sm font-bold">{t('contactCenter.familyPhoneNumber')}</h2></div>
          {phone ? (
            <p className="text-lg font-semibold tracking-tight">{formatPhone(phone)}</p>
          ) : channel?.provisioning_status === 'pending' ? (
            <p className="text-sm text-amber-500">{t('contactCenter.requestedActivatingShortly')}</p>
          ) : (
            <p className="text-sm text-muted">{t('contactCenter.noDedicatedNumberYet')}</p>
          )}
          {canManage && !phone && (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <input
                value={areaCode} onChange={(e) => setAreaCode(e.target.value.replace(/\D/g, '').slice(0, 3))}
                placeholder={t('contactCenter.areaCode')} inputMode="numeric" aria-label={t('contactCenter.preferredAreaCode')}
                className="h-9 w-28 rounded-lg border border-border bg-bg px-3 text-sm focus-ring" />
              <button
                type="button" disabled={pending}
                onClick={() => run(() => provisionNumberAction(areaCode))}
                className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3 py-2 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-50">
                {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Phone className="h-4 w-4" />}
                {t('contactCenter.getANumber')}
              </button>
            </div>
          )}
          {!twilioReady && !phone && (
            <p className="mt-2 text-xs text-muted">{t('contactCenter.telephonyActivatesOnceTwilioIsConnected')}</p>
          )}
        </div>
      </div>

      {/* AI concierge controls */}
      {canManage && (
        <div className="rounded-2xl border border-border bg-surface/40 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2"><Bot className="h-4 w-4 text-brand-text" /><h2 className="text-sm font-bold">{t('contactCenter.aiConcierge')}</h2></div>
            <button
              type="button" disabled={pending}
              onClick={() => run(() => updateConciergeAction({ enabled: !conciergeOn }))}
              className={cn('inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition',
                conciergeOn ? 'bg-emerald-500/15 text-emerald-500' : 'bg-elevated text-muted')}>
              <ShieldCheck className="h-3.5 w-3.5" /> {conciergeOn ? 'On' : 'Off'}
            </button>
          </div>
          <p className="mt-1 text-xs text-muted">{t('contactCenter.answersCallsTextsSummarizesThemFor')}</p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1 block text-xs font-semibold text-muted">{t('contactCenter.greeting')}</span>
              <textarea
                value={greeting} onChange={(e) => setGreeting(e.target.value)} rows={2}
                placeholder={tr('contactCenter.hiYouveReachedTheSmithsI')}
                className="w-full resize-y rounded-lg border border-border bg-bg px-3 py-2 text-sm outline-none focus:border-brand" />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-semibold text-muted">{t('contactCenter.urgentFallbackNumber')}</span>
              <input
                value={forwardTo} onChange={(e) => setForwardTo(e.target.value)}
                placeholder="+1 555 123 4567"
                className="h-9 w-full rounded-lg border border-border bg-bg px-3 text-sm outline-none focus:border-brand" />
            </label>
          </div>
          <button
            type="button" disabled={pending}
            onClick={() => run(() => updateConciergeAction({ greeting, forwardTo: forwardTo.trim() || null }))}
            className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-sm font-semibold transition hover:bg-elevated disabled:opacity-50">
            {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />} {t('contactCenter.saveConciergeSettings')}
          </button>
        </div>
      )}

      {/* Unified inbox */}
      <div>
        <div className="mb-3 flex items-center gap-2"><Inbox className="h-4 w-4 text-muted" /><h2 className="text-lg font-bold">{t('contactCenter.inbox')}</h2>
          <span className="rounded-full bg-elevated px-2 py-0.5 text-xs font-semibold text-muted">{messages.length}</span>
        </div>
        {messages.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border py-16 text-center">
            <p className="text-sm font-semibold">{t('contactCenter.nothingHereYet')}</p>
            <p className="mt-1 text-xs text-muted">{t('contactCenter.callsTextsAndEmailsToYour')}</p>
          </div>
        ) : (
          <ul className="space-y-2.5">
            {messages.map((m) => {
              const Icon = CHANNEL_ICON[m.channel] ?? MailIcon;
              const meta = intentMeta(m.ai_intent ?? 'other');
              const outbound = m.direction === 'outbound';
              const replyCopy = m.channel === 'sms' ? SMS_REPLY_COPY[smsReplyStatuses[m.id] ?? 'unavailable'] : null;
              return (
                <li key={m.id} id={`inbox-message-${m.id}`} className={cn('scroll-mt-24 rounded-2xl border border-border bg-surface/40 p-4', m.status === 'new' && !outbound && 'ring-1 ring-brand/30')}>
                  <div className="flex items-start gap-3">
                    <span className={cn('mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-elevated', meta.tone)}><Icon className="h-[1.125rem] w-[1.125rem]" /></span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        {outbound
                          ? <span className="text-[10px] font-bold uppercase tracking-wide text-muted">{t('contactCenter.conciergeReply')}</span>
                          : <span className={cn('text-[10px] font-bold uppercase tracking-wide', meta.tone)}>{meta.emoji} {meta.label}</span>}
                        <span className="text-xs text-muted">{outbound ? `to ${formatPhone(m.to_addr) }` : `from ${m.from_addr ? formatPhone(m.from_addr) : 'unknown'}`}</span>
                        <span suppressHydrationWarning className="ml-auto text-[11px] text-muted">{fmtTimeAgo7(m.occurred_at)}</span>
                      </div>
                      <p className="mt-1 text-sm text-fg">{m.ai_summary || m.body}</p>
                      {replyCopy && (
                        <div className="mt-2 rounded-lg bg-elevated/60 px-3 py-2 text-xs text-muted">
                          <p className="font-semibold">{t(replyCopy[0])}</p>
                          <p className="mt-1">{t(replyCopy[1])}</p>
                        </div>
                      )}
                      {!outbound && canFile && (
                        <div className="mt-2 flex items-center gap-3">
                          {m.status !== 'read' && (
                            <button type="button" disabled={pending} onClick={() => run(() => setMessageStatusAction(m.id, 'read'))}
                              className="inline-flex items-center gap-1 text-xs font-semibold text-muted hover:text-fg disabled:opacity-50"><Circle className="h-3 w-3" /> {t('contactCenter.markRead')}</button>
                          )}
                          {m.status !== 'archived' && (
                            <button type="button" disabled={pending} onClick={() => run(() => setMessageStatusAction(m.id, 'archived'))}
                              className="inline-flex items-center gap-1 text-xs font-semibold text-muted hover:text-fg disabled:opacity-50"><Archive className="h-3 w-3" /> {t('contactCenter.archive')}</button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <p className="flex items-center gap-1.5 text-xs text-muted">
        <ArrowRight className="h-3.5 w-3.5" /> {t('contactCenter.everythingRoutesToOnePlaceYour')}
      </p>
    </div>
  );
}
