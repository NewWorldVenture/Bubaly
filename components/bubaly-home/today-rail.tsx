// Today, as a quiet timeline: what is on the family's schedule, then what is
// due or overdue. Times arrive already in the family's zone (lib/bubaly-home/load.ts).
import Link from 'next/link';
import { Bell, CalendarDays, CheckCircle2, ChevronRight, ClipboardCheck, Clock } from 'lucide-react';
import { Avatar } from '@/components/ui/avatar';
import { getTranslations } from '@/lib/i18n/server';
import type { HomeMember, HomeTodayItem } from '@/lib/bubaly-home/compose';
import { cn } from '@/lib/utils/cn';

const KIND_ICON = { event: CalendarDays, reminder: Bell, chore: ClipboardCheck, todo: CheckCircle2 } as const;

export async function TodayRail({
  schedule, tasks, scheduleUnavailable, dueUnavailable, insightsUnavailable, members, className, headingId = 'bubaly-home-today',
}: {
  schedule: HomeTodayItem[];
  tasks: HomeTodayItem[];
  scheduleUnavailable: boolean;
  dueUnavailable: boolean;
  insightsUnavailable: boolean;
  members: HomeMember[];
  className?: string;
  /** Unique per copy on the page (the rail and the phone's sheet). */
  headingId?: string;
}) {
  const t = await getTranslations();
  const byId = new Map(members.map((m) => [m.id, m]));
  const empty = !scheduleUnavailable && !dueUnavailable && schedule.length === 0 && tasks.length === 0;

  return (
    <section aria-labelledby={headingId} className={cn('min-w-0', className)}>
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 id={headingId} className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-muted">
          <Clock className="h-4 w-4 text-brand-text" aria-hidden /> {t('bubalyHome.today.title')}
        </h2>
        <Link href="/dashboard/calendar" className="inline-flex items-center gap-0.5 text-xs font-semibold text-brand-text hover:underline focus-ring coarse:min-h-11">
          {t('bubalyHome.today.viewCalendar')} <ChevronRight className="h-3.5 w-3.5" aria-hidden />
        </Link>
      </div>

      {scheduleUnavailable && (
        <p role="alert" className="mb-2 text-sm text-muted">
          {t('bubalyHome.today.scheduleUnavailable')}{' '}
          <Link href="/home" className="font-semibold underline underline-offset-2 focus-ring">{t('bubalyHome.today.tryAgain')}</Link>
        </p>
      )}
      {dueUnavailable && (
        <p role="alert" className="mb-2 text-sm text-muted">
          {t('bubalyHome.today.dueUnavailable')}{' '}
          <Link href="/home" className="font-semibold underline underline-offset-2 focus-ring">{t('bubalyHome.today.tryAgain')}</Link>
        </p>
      )}
      {empty && (
        <p className="rounded-2xl border border-dashed border-border px-4 py-5 text-center text-sm text-muted">{t('bubalyHome.today.empty')}</p>
      )}

      {schedule.length > 0 && (
        <ol className="relative space-y-1 before:absolute before:bottom-3 before:left-[0.6875rem] before:top-3 before:w-px before:bg-border" aria-label={t('bubalyHome.today.scheduleLabel')}>
          {schedule.map((item) => {
            const who = item.memberId ? byId.get(item.memberId) : undefined;
            const Icon = KIND_ICON[item.kind];
            // A schedule insight ("Leave by 5:25 PM") outranks who it is for.
            const sub = item.severity
              ? item.reason
              : [item.kind === 'reminder' ? t('bubalyHome.today.reminder') : null, who?.name ?? null].filter(Boolean).join(' · ');
            return (
              <li key={item.key} className="relative">
                <Link href={item.href} className={cn('group flex min-h-11 items-start gap-3 rounded-xl py-1.5 pr-2 transition hover:bg-elevated/60 focus-ring', item.past && 'opacity-60')}>
                  <span className={cn('relative z-10 mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full border bg-bg',
                    item.severity === 'urgent' ? 'border-rose-400/60 text-rose-400' : item.severity === 'warn' ? 'border-amber-400/60 text-amber-500' : 'border-border text-brand-text')}>
                    <Icon className="h-3 w-3" aria-hidden />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline gap-2">
                      <span className="shrink-0 text-xs font-semibold tabular-nums text-brand-text">{item.timeLabel}</span>
                      {/* Two lines before an ellipsis: a narrow rail would cut most titles after a word. */}
                      <span className="line-clamp-2 min-w-0 break-words text-sm font-semibold">{item.title}</span>
                    </span>
                    {sub && (
                      <span className={cn('line-clamp-2 block break-words text-xs',
                        item.severity === 'urgent' ? 'font-semibold text-rose-400' : item.severity === 'warn' ? 'font-semibold text-amber-500' : 'text-muted')}>
                        {sub}
                      </span>
                    )}
                  </span>
                </Link>
              </li>
            );
          })}
        </ol>
      )}
      {insightsUnavailable && schedule.length > 0 && (
        <p className="mt-2 text-xs text-muted">{t('bubalyHome.today.insightsUnavailable')}</p>
      )}

      {tasks.length > 0 && (
        <div className={cn(schedule.length > 0 && 'mt-4 border-t border-border pt-4')}>
          <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted">{t('bubalyHome.today.dueHeading')}</h3>
          <ul className="space-y-1">
            {tasks.map((item) => {
              const who = item.memberId ? byId.get(item.memberId) : undefined;
              return (
                <li key={item.key}>
                  <Link href={item.href} className="flex min-h-11 items-center gap-3 rounded-xl py-1 pr-2 transition hover:bg-elevated/60 focus-ring">
                    <span className={cn('h-4 w-4 shrink-0 rounded-full border-2', item.overdue ? 'border-rose-400/70' : 'border-emerald-400/60')} aria-hidden />
                    {/* The title gets the row's width and the due badge sits under it,
                        so a narrow rail does not cut the title to a few letters. */}
                    <span className="min-w-0 flex-1">
                      <span className="line-clamp-2 block break-words text-sm">{item.title}</span>
                      <span className={cn('mt-0.5 inline-block rounded-md px-1.5 py-0.5 text-xs font-semibold', item.overdue ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400' : 'bg-amber-500/15 text-amber-700 dark:text-amber-400')}>{item.reason}</span>
                    </span>
                    {who && <Avatar name={who.name} color={who.color} size={22} className="shrink-0" />}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}
