'use client';

// Full history view for the Super Admin Notification Center. The bell only
// surfaces the last 20; this page loads the full admin_notifications feed
// (service-role, super-admin gated in the layout) with kind + unread filters,
// per-row mark-read, mark-all-read, and deep links into the relevant console.

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState, useTransition } from 'react';
import {
  Bell, MessageSquare, Bug, Github, LifeBuoy, ShieldAlert, Info, Check,
  Sparkles, CreditCard, TrendingDown, ArrowUpRight,
} from 'lucide-react';
import {
  adminNoteKindMeta, filterAdminNotes, NOTIFICATION_KIND_ORDER,
  type AdminNotificationRow,
} from '@/lib/admin/notifications';
import { markAdminNotesReadAction } from '@/app/(app)/admin/notifications-actions';
import { cn } from '@/lib/utils/cn';
import { useLocale, useTranslations } from '@/components/i18n/locale-provider';
import { useHydrationSafeFormat } from '@/components/i18n/use-format';

const ICONS: Record<string, typeof Bell> = {
  feedback_new: MessageSquare,
  github_sync: Github,
  github_error: Github,
  support_ticket: LifeBuoy,
  marketplace_report: ShieldAlert,
  family_signup: Sparkles,
  subscription: CreditCard,
  subscription_churn: TrendingDown,
  info: Info,
};

function timeAgo(iso: string, fmtDate: (v: string) => string): string {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 604800) return `${Math.floor(s / 86400)}d ago`;
  return fmtDate(iso);
}

/**
 * `notifications` is the newest few hundred, listed; `totals` are the whole
 * feed's, counted (the page's head:true counts). The chips and Mark all read
 * go by the totals, which a tally of the list stopped at, and the list says
 * when it holds only part of the feed.
 */
export function AdminNotificationsList({ notifications, totals }: {
  notifications: AdminNotificationRow[];
  totals: { all: number; unread: number; byKind: Record<string, number> };
}) {
  const t = useTranslations();
  const locale = useLocale().code;
  const { fmtDate } = useHydrationSafeFormat();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [kind, setKind] = useState<'all' | string>('all');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const counts = totals.byKind;
  const unread = totals.unread;
  const visible = useMemo(
    () => filterAdminNotes(notifications, { kind, unreadOnly }),
    [notifications, kind, unreadOnly],
  );

  // Only the kinds the feed actually holds get a chip.
  const kindChips = NOTIFICATION_KIND_ORDER.filter((k) => counts[k]);

  // A server action that THROWS (a dropped connection, a failed request) used
  // to skip setError, and inside an async transition React rethrows it to the
  // route error boundary, which replaced the whole list. Say it here instead.
  function markRead(ids?: string[]) {
    start(async () => {
      let result: Awaited<ReturnType<typeof markAdminNotesReadAction>>;
      try {
        result = await markAdminNotesReadAction(ids);
      } catch {
        setError(t('notificationsActions.couldNotUpdateNotifications'));
        return;
      }
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setError(null);
      router.refresh();
    });
  }

  return (
    <div className="space-y-4">
      {error && <p role="alert" className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">{error}</p>}
      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setKind('all')}
          className={cn(
            'rounded-full border px-3 py-1.5 text-xs font-semibold transition',
            kind === 'all' ? 'border-brand bg-brand/10 text-brand-text' : 'border-border text-muted hover:bg-elevated',
          )}
        >
          All <span className="ml-1 font-normal">{totals.all.toLocaleString(locale)}</span>
        </button>
        {kindChips.map((k) => {
          const meta = adminNoteKindMeta(k);
          return (
            <button
              key={k}
              type="button"
              onClick={() => setKind(k)}
              className={cn(
                'rounded-full border px-3 py-1.5 text-xs font-semibold transition',
                kind === k ? 'border-brand bg-brand/10 text-brand-text' : 'border-border text-muted hover:bg-elevated',
              )}
            >
              {meta.label} <span className="ml-1 font-normal">{counts[k].toLocaleString(locale)}</span>
            </button>
          );
        })}

        <div className="ml-auto flex items-center gap-2">
          <button
            type="button"
            onClick={() => setUnreadOnly((v) => !v)}
            className={cn(
              'rounded-lg border px-3 py-1.5 text-xs font-semibold transition',
              unreadOnly ? 'border-brand bg-brand/10 text-brand-text' : 'border-border text-muted hover:bg-elevated',
            )}
          >
            {t('adminNotificationsList.unreadOnly')}
          </button>
          {unread > 0 && (
            <button
              type="button"
              onClick={() => markRead()}
              disabled={pending}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs font-semibold text-fg transition hover:bg-elevated disabled:opacity-50"
            >
              <Check className="h-3.5 w-3.5" /> {t('adminNotificationsList.markAllRead')}
            </button>
          )}
        </div>
      </div>

      {totals.all > notifications.length && (
        <p className="text-xs text-muted">{t('adminCeiling.listAndFiltersShowTheNewest', { shown: notifications.length.toLocaleString(locale), total: totals.all.toLocaleString(locale) })}</p>
      )}

      {/* List */}
      <div className="overflow-hidden rounded-xl border border-border bg-surface/40">
        {visible.length === 0 ? (
          <p className="px-4 py-16 text-center text-sm text-muted">
            {notifications.length === 0 ? 'No notifications yet. You’re all caught up. 🎉' : 'Nothing matches these filters.'}
          </p>
        ) : (
          <ul className="divide-y divide-border/60">
            {visible.map((n) => {
              const Icon = ICONS[n.kind] ?? (n.kind === 'feedback_new' ? Bug : Info);
              const meta = adminNoteKindMeta(n.kind);
              return (
                <li
                  key={n.id}
                  className={cn(
                    'flex items-start gap-3 px-4 py-4 transition hover:bg-elevated/60',
                    !n.is_read && 'bg-brand/[0.04]',
                  )}
                >
                  <span className={cn('mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-elevated', meta.tone)}>
                    <Icon className="h-[1.125rem] w-[1.125rem]" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className={cn('text-[10px] font-bold uppercase tracking-wide', meta.tone)}>{meta.label}</span>
                      {!n.is_read && <span className="h-1.5 w-1.5 rounded-full bg-brand" />}
                      <span className="ml-auto text-[11px] text-muted" suppressHydrationWarning>{timeAgo(n.created_at, fmtDate)}</span>
                    </div>
                    <p className="mt-0.5 text-sm font-semibold text-fg">{n.title}</p>
                    {n.body && <p className="mt-0.5 whitespace-pre-line text-xs text-muted">{n.body}</p>}
                    <div className="mt-2 flex items-center gap-3">
                      {n.url && (
                        <Link
                          href={n.url}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-brand-text hover:underline"
                        >{t('adminNotificationsList.open')}{' '}<ArrowUpRight className="h-3 w-3" />
                        </Link>
                      )}
                      {!n.is_read && (
                        <button
                          type="button"
                          onClick={() => markRead([n.id])}
                          disabled={pending}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-muted hover:text-fg disabled:opacity-50"
                        >
                          <Check className="h-3 w-3" />{' '}{t('adminNotificationsList.markRead')}</button>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
